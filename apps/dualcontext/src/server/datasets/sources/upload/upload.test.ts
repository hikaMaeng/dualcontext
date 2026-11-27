import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import type { DatasetContext } from "../../types.js";
import { SourceError } from "../errors/index.js";
import { saveUpload, sweepUploads, uploadFiles, uploadsRoot } from "./index.js";
import { isSanitized, sanitizeFileName } from "./name.js";

async function context(referenced: string[] | Error = []) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dsc-up-"));
  const pool = {
    query: async () => {
      if (referenced instanceof Error) throw referenced;
      return { rows: referenced.map((id) => ({ id })) };
    }
  };
  const ctx = { pool, dataDir } as unknown as DatasetContext;
  return { ctx, dataDir, done: () => rm(dataDir, { recursive: true, force: true }) };
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

test("파일 이름 정리: 경로 · 제어 문자 · 금지 글자 · 숨김 · 예약 이름 · 긴 이름", () => {
  assert.equal(sanitizeFileName("../../etc/passwd.csv"), "passwd.csv");
  assert.equal(sanitizeFileName("C:\\Users\\me\\보고서 2026.md"), "보고서 2026.md");
  assert.equal(sanitizeFileName(".hidden.txt"), "hidden.txt");
  assert.equal(sanitizeFileName("a<b>c:d|e?f*g#h%i\u0001.json"), "a_b_c_d_e_f_g_h_i_.json");
  assert.equal(sanitizeFileName("con.txt"), "_con.txt");
  assert.equal(sanitizeFileName("LPT1.tar.csv"), "_LPT1.tar.csv");
  assert.equal(sanitizeFileName("name. . ."), "name");
  assert.equal(sanitizeFileName("   "), "file");
  assert.equal(sanitizeFileName("..."), "file");
  const long = sanitizeFileName(`${"가".repeat(200)}.jsonl`);
  assert.ok(Buffer.byteLength(long) <= 180);
  assert.ok(long.endsWith(".jsonl"));
  // 정규화(NFD → NFC): 같은 글자는 같은 이름.
  assert.equal(sanitizeFileName("한글.md".normalize("NFD")), "한글.md");
  assert.equal(isSanitized("ok.md"), true);
  assert.equal(isSanitized("../x.md"), false);
});

test("업로드: 스트리밍 저장 · sha256 · 같은 uploadId 에 파일 추가 · 같은 이름은 덮어쓰기 · 이름 순 목록", async () => {
  const { ctx, dataDir, done } = await context();
  try {
    const first = await saveUpload(ctx, { name: "b.md", body: Readable.from(["# 제목\n", "본문"]), maxBytes: 1000 });
    assert.match(first.uploadId, /^[a-f0-9]{32}$/);
    assert.deepEqual(first.file, { name: "b.md", originalName: "b.md", size: Buffer.byteLength("# 제목\n본문"), sha256: sha("# 제목\n본문"), format: "markdown" });
    await saveUpload(ctx, { uploadId: first.uploadId, name: "dir/a.csv", body: Readable.from(["x\n1\n"]), maxBytes: 1000 });
    await saveUpload(ctx, { uploadId: first.uploadId, name: "b.md", body: Readable.from(["바뀜"]), maxBytes: 1000 });
    const files = await uploadFiles(ctx, first.uploadId);
    assert.deepEqual(
      files.map((f) => [f.path, f.size, f.format]),
      [
        ["a.csv", 4, "csv"],
        ["b.md", Buffer.byteLength("바뀜"), "markdown"]
      ]
    );
    // 임시 파일이 남지 않는다.
    assert.deepEqual(await readdir(path.join(uploadsRoot(dataDir), first.uploadId)), ["a.csv", "b.md"]);
    const only = await uploadFiles(ctx, first.uploadId, ["b.md"]);
    assert.deepEqual(
      only.map((f) => f.path),
      ["b.md"]
    );
  } finally {
    await done();
  }
});

test("업로드 상한: 스트림이 maxBytes 를 넘으면 지우고 413, 예상 크기가 넘으면 쓰기 전에 413, 새 업로드 폴더도 지운다", async () => {
  const { ctx, dataDir, done } = await context();
  try {
    await assert.rejects(
      saveUpload(ctx, { name: "big.txt", body: Readable.from([Buffer.alloc(600), Buffer.alloc(600)]), maxBytes: 1000 }),
      (error: unknown) => error instanceof SourceError && error.status === 413 && error.code === "too-large"
    );
    assert.deepEqual(await readdir(uploadsRoot(dataDir)), []);
    await assert.rejects(saveUpload(ctx, { name: "big.txt", body: Readable.from([]), maxBytes: 10, expectedBytes: 11 }), (error: unknown) => error instanceof SourceError && error.status === 413);
    const kept = await saveUpload(ctx, { name: "ok.txt", body: Readable.from(["ok"]), maxBytes: 10 });
    await assert.rejects(saveUpload(ctx, { uploadId: kept.uploadId, name: "big.txt", body: Readable.from([Buffer.alloc(20)]), maxBytes: 10 }), SourceError);
    assert.deepEqual(await readdir(path.join(uploadsRoot(dataDir), kept.uploadId)), ["ok.txt"]);
  } finally {
    await done();
  }
});

test("업로드 디스크 검사: 남은 디스크가 필요한 바이트 + 여유보다 적으면 507 이고 아무것도 남기지 않는다", async () => {
  const { ctx, dataDir, done } = await context();
  try {
    await assert.rejects(
      saveUpload(ctx, { name: "a.txt", body: Readable.from(["x"]), maxBytes: 10, expectedBytes: 1, reserveBytes: Number.MAX_SAFE_INTEGER }),
      (error: unknown) => error instanceof SourceError && error.status === 507 && error.code === "insufficient-storage"
    );
    assert.deepEqual(await readdir(uploadsRoot(dataDir)), []);
  } finally {
    await done();
  }
});

test("업로드 거부: 모르는 형식 415, 잘못된 uploadId 400, 없는 uploadId 404, 없는 파일 · 정리 안 된 이름", async () => {
  const { ctx, done } = await context();
  try {
    await assert.rejects(saveUpload(ctx, { name: "x.exe", body: Readable.from(["x"]), maxBytes: 10 }), (error: unknown) => error instanceof SourceError && error.status === 415);
    await assert.rejects(saveUpload(ctx, { uploadId: "../../etc", name: "a.txt", body: Readable.from(["x"]), maxBytes: 10 }), (error: unknown) => error instanceof SourceError && error.status === 400);
    await assert.rejects(saveUpload(ctx, { uploadId: "0".repeat(32), name: "a.txt", body: Readable.from(["x"]), maxBytes: 10 }), (error: unknown) => error instanceof SourceError && error.status === 404);
    const saved = await saveUpload(ctx, { name: "a.txt", body: Readable.from(["x"]), maxBytes: 10 });
    await assert.rejects(uploadFiles(ctx, saved.uploadId, ["missing.txt"]), (error: unknown) => error instanceof SourceError && error.status === 404);
    await assert.rejects(uploadFiles(ctx, saved.uploadId, ["../a.txt"]), (error: unknown) => error instanceof SourceError && error.status === 400);
    await assert.rejects(uploadFiles(ctx, "f".repeat(32)), (error: unknown) => error instanceof SourceError && error.status === 404);
  } finally {
    await done();
  }
});

test("업로드 청소: 24시간 지난 참조 없는 업로드만 지우고, 데이터셋 테이블을 못 읽으면 아무것도 지우지 않는다", async () => {
  const referencedId = "a".repeat(32);
  const oldId = "b".repeat(32);
  const freshId = "c".repeat(32);
  const { ctx, dataDir, done } = await context([referencedId]);
  try {
    const root = uploadsRoot(dataDir);
    const old = new Date(Date.now() - 48 * 3600 * 1000);
    for (const id of [referencedId, oldId, freshId]) {
      await mkdir(path.join(root, id), { recursive: true });
      await writeFile(path.join(root, id, "f.txt"), "x");
      if (id !== freshId) {
        await utimes(path.join(root, id, "f.txt"), old, old);
        await utimes(path.join(root, id), old, old);
      }
    }
    await mkdir(path.join(root, "not-an-upload"));
    const broken = { ...ctx, pool: { query: async () => Promise.reject(new Error("no table")) } } as unknown as DatasetContext;
    assert.deepEqual(await sweepUploads(broken), []);
    assert.deepEqual(await sweepUploads(ctx), [oldId]);
    assert.deepEqual((await readdir(root)).sort(), [referencedId, freshId, "not-an-upload"].sort());
  } finally {
    await done();
  }
});
