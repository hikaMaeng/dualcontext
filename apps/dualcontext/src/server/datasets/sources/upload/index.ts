// 업로드 출처(담당 C): 볼륨 `datasets/uploads/<uploadId>/` 에 스트리밍 저장. 파일 이름은 정리해서 쓴다(경로 이탈 · 숨김 · 예약 이름 차단).
// 상태: 디스크의 파일만(테이블 없음). 키 = uploadId(서버가 만든 무작위 id), 수명 = 데이터셋이 참조하는 동안. 참조 없는 업로드는 화면의 지우기 · 데이터셋 삭제(remove.ts)가
// 바로 지우고, 남은 것은 24시간 뒤 이 모듈의 청소가 지운다.
// 저장은 같은 폴더의 임시 파일(`.<무작위>.part`)에 쓰고 끝나면 이름을 바꾼다: 중간에 끊긴 업로드가 파일 목록에 섞이지 않는다.
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, readdir, rename, rm, rmdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { DatasetUploadResponse } from "dualcontext_domain/common";
import { formatOf } from "../../parse/index.js";
import type { DatasetContext, SourceFile } from "../../types.js";
import { ensureFreeSpace, minFreeBytes } from "../disk/index.js";
import { SourceError } from "../errors/index.js";
import { localFile } from "../local/index.js";
import { isSanitized, sanitizeFileName } from "./name.js";
import { outstandingBytes, releaseUpload, reserveUpload, type Reservation } from "./reservations.js";

/** 업로드 하나에 넣을 수 있는 파일 수(출발값). */
export const maxUploadFiles = 2_000;
/** 참조 없는 업로드를 지우기까지의 시간. */
export const uploadTtlMs = 24 * 60 * 60 * 1000;
const sweepIntervalMs = 60 * 60 * 1000;
const uploadIdPattern = /^[a-f0-9]{32}$/;

export function uploadsRoot(dataDir: string): string {
  return path.join(dataDir, "datasets", "uploads");
}

/** 업로드 폴더 절대 경로. uploadId 형식이 아니면 400 invalid-upload(경로 이탈 차단). */
export function uploadDir(ctx: DatasetContext, uploadId: string): string {
  if (!uploadIdPattern.test(uploadId)) throw new SourceError("invalid-upload", 400, "uploadId must be 32 lowercase hex characters");
  return path.join(uploadsRoot(ctx.dataDir), uploadId);
}

/** 업로드 폴더의 완성된 파일 이름(임시 · 숨김 파일 제외, 일반 파일만, 코드 단위 순). */
async function completedNames(dir: string): Promise<string[]> {
  const names: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isFile() && !entry.name.startsWith(".")) names.push(entry.name);
  }
  return names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * 마지막 청소 시각(ms). 키 = 없음(프로세스에 하나), 범위 · 수명 = 프로세스, 상한 = 값 하나, 비우는 쪽 = 없음(덮어쓴다).
 * 업로드가 들어올 때 한 시간에 한 번까지만 청소를 돈다(서버 시작 훅 없이 이 모듈 안에서 끝낸다).
 */
let lastSweepAt = 0;

/**
 * 참조 없는 오래된 업로드를 지운다: 폴더와 그 안 파일 중 가장 새 수정 시각이 ttl 보다 오래됐고 어떤 데이터셋도 그 uploadId 를 가리키지 않으면 폴더째 지운다.
 * 데이터셋 테이블을 읽지 못하면(아직 없음 · DB 오류) 아무것도 지우지 않는다. 지운 uploadId 를 돌려준다.
 */
export async function sweepUploads(ctx: DatasetContext, now: number = Date.now(), ttlMs: number = uploadTtlMs): Promise<string[]> {
  let referenced: Set<string>;
  try {
    const { rows } = await ctx.pool.query<{ id: string | null }>("select source->>'uploadId' as id from datasets where source->>'kind' = 'upload'");
    referenced = new Set(rows.map((row) => row.id ?? ""));
  } catch {
    return [];
  }
  const root = uploadsRoot(ctx.dataDir);
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const id of entries) {
    if (!uploadIdPattern.test(id) || referenced.has(id)) continue;
    const dir = path.join(root, id);
    try {
      let newest = (await lstat(dir)).mtimeMs;
      for (const name of await readdir(dir)) newest = Math.max(newest, (await lstat(path.join(dir, name))).mtimeMs);
      if (now - newest < ttlMs) continue;
      await rm(dir, { recursive: true, force: true });
      removed.push(id);
    } catch {
      // 다른 요청이 같은 폴더를 지우거나 쓰는 중이면 다음 청소에 맡긴다.
    }
  }
  return removed;
}

/**
 * 본문 스트림을 저장한다. uploadId 가 없으면 새로 만든다. 상한(maxBytes)을 넘으면 지우고 오류(라우터가 413).
 * expectedBytes(Content-Length)를 주면 쓰기 전에 상한과 남은 디스크(expectedBytes + reserveBytes)를 확인한다. 같은 이름은 덮어쓴다.
 * 형식을 모르는 이름은 415, 디스크 부족은 507, 없는 uploadId 는 404, 동시 업로드 상한(기본 4, reservations.ts)이면 429.
 */
export async function saveUpload(
  ctx: DatasetContext,
  input: { uploadId?: string; name: string; body: Readable; maxBytes: number; expectedBytes?: number; reserveBytes?: number; maxConcurrent?: number }
): Promise<DatasetUploadResponse> {
  const name = sanitizeFileName(input.name);
  const format = formatOf(name);
  if (format === null) throw new SourceError("unsupported-format", 415, `unsupported file type: ${name}`);
  if (input.expectedBytes !== undefined && input.expectedBytes > input.maxBytes) throw new SourceError("too-large", 413, `file is larger than ${input.maxBytes} bytes`);
  // 동시 업로드 자리 + 디스크 예약(reservations.ts). Content-Length 가 없으면 파일 상한만큼 잡는다.
  const slot = reserveUpload(input.expectedBytes ?? input.maxBytes, input.maxConcurrent);
  try {
    return await saveReserved(ctx, input, name, format, slot);
  } finally {
    releaseUpload(slot);
  }
}

async function saveReserved(
  ctx: DatasetContext,
  input: Parameters<typeof saveUpload>[1],
  name: string,
  format: NonNullable<ReturnType<typeof formatOf>>,
  slot: Reservation
): Promise<DatasetUploadResponse> {

  const root = uploadsRoot(ctx.dataDir);
  await mkdir(root, { recursive: true });
  const created = input.uploadId === undefined;
  const uploadId = input.uploadId ?? randomBytes(16).toString("hex");
  const dir = uploadDir(ctx, uploadId);
  if (created) await mkdir(dir);
  else {
    const info = await stat(dir).catch(() => null);
    if (info === null || !info.isDirectory()) throw new SourceError("not-found", 404, `upload ${uploadId} does not exist`);
    const names = await completedNames(dir);
    if (names.length >= maxUploadFiles && !names.includes(name)) throw new SourceError("too-many-files", 413, `an upload holds at most ${maxUploadFiles} files`);
  }

  const temp = path.join(dir, `.${randomBytes(8).toString("hex")}.part`);
  const hash = createHash("sha256");
  let size = 0;
  try {
    // 내 예약 + 다른 진행 중 업로드가 아직 쓰지 않은 예약을 함께 본다(동시 업로드가 합쳐 볼륨을 채우지 않게).
    await ensureFreeSpace(root, slot.reserved + outstandingBytes(slot), input.reserveBytes ?? minFreeBytes);
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        slot.written = size;
        if (size > input.maxBytes) return done(new SourceError("too-large", 413, `file is larger than ${input.maxBytes} bytes`));
        hash.update(chunk);
        done(null, chunk);
      }
    });
    // 본문은 pipeline 에 넣지 않는다: 실패해도 요청 스트림(소켓)을 부수지 않아야 라우터가 413 · 507 응답을 보낼 수 있다.
    const onBodyError = (error: Error) => meter.destroy(error);
    // 클라이언트가 끊으면 끝(end) 없이 닫힌다: 반쪽 파일을 완성본으로 바꾸지 않는다.
    const onBodyClose = () => {
      if (!input.body.readableEnded) meter.destroy(new Error("upload stream closed before the end"));
    };
    input.body.once("error", onBodyError);
    input.body.once("close", onBodyClose);
    input.body.pipe(meter);
    try {
      await pipeline(meter, createWriteStream(temp, { flags: "wx" }));
    } finally {
      input.body.unpipe(meter);
      input.body.off("error", onBodyError);
      input.body.off("close", onBodyClose);
    }
    await rename(temp, path.join(dir, name));
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    if (created) await rmdir(dir).catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw new SourceError("insufficient-storage", 507, "disk full while saving the upload");
    throw error;
  }

  if (Date.now() - lastSweepAt > sweepIntervalMs) {
    lastSweepAt = Date.now();
    void sweepUploads(ctx).catch(() => undefined);
  }
  return { uploadId, file: { name, originalName: input.name.slice(0, 500), size, sha256: hash.digest("hex"), format } };
}

/** 업로드의 파일들(이름 순). files 를 주면 그 이름만(정리된 이름이어야 하고 없으면 404). */
export async function uploadFiles(ctx: DatasetContext, uploadId: string, files?: string[]): Promise<SourceFile[]> {
  const dir = uploadDir(ctx, uploadId);
  let names: string[];
  try {
    names = await completedNames(dir);
  } catch {
    throw new SourceError("not-found", 404, `upload ${uploadId} does not exist`);
  }
  let chosen = names;
  if (files !== undefined) {
    for (const file of files) {
      if (!isSanitized(file) || file.startsWith(".")) throw new SourceError("invalid-name", 400, `invalid upload file name: ${file}`);
      if (!names.includes(file)) throw new SourceError("not-found", 404, `upload file ${file} does not exist`);
    }
    const wanted = new Set(files);
    chosen = names.filter((name) => wanted.has(name));
  }
  const out: SourceFile[] = [];
  for (const name of chosen) {
    const absolute = path.join(dir, name);
    const info = await lstat(absolute);
    if (!info.isFile()) continue;
    out.push(localFile(absolute, name, info.size));
  }
  return out;
}
