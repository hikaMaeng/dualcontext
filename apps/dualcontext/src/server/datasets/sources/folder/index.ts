// 폴더 출처(담당 C): 볼륨 안 경로(`workspace/<project>/docs`)와 포함 · 제외 glob. 읽기 전용 bind mount 를 재사용한다.
// 심볼릭 링크는 실제 경로를 다시 검사해 볼륨 밖 · pgdata 를 막는다. 경로 검증은 collect/folder 의 resolveVolumeFolder 와 같은 규칙.
// 순서: 폴더마다 이름(UTF-16 코드 단위) 순으로 깊이 우선 — 같은 트리면 언제나 같은 순서다(빌드 재개 기준). 같은 실제 폴더는 한 번만 들어간다(링크 순환 차단).
// 숨김 경로(점으로 시작하는 이름: .git · .env · .ssh …)는 기본으로 목록 · 탐색 · 미리보기에서 뺀다. 포함 glob 이 점 조각을 직접 적으면(`.github/**`) 그 탐색에서만 들어간다.
// 속도: 항목 종류는 디렉터리 항목 정보(Dirent)로 판정하고 링크만 realpath · stat 한다. 크기가 필요한 stat 은 포함 · 제외를 통과한 파일에만 한다
// (9p bind 에서 항목마다 stat 하면 탐색이 몇 배 느려진다). 파일 시스템이 종류를 알려 주지 않으면(DT_UNKNOWN) 그 항목만 lstat 한다.
import type { Dirent } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { DatasetFolderEntry, DatasetFolderListing, FolderSource, SourceRevision } from "dualcontext_domain/common";
import { throwIfAborted } from "../../../collect/abort/index.js";
import { formatOf } from "../../parse/index.js";
import type { DatasetContext, ReadOptions, SourceFile } from "../../types.js";
import { SourceError } from "../errors/index.js";
import { localFile } from "../local/index.js";
import { globMatcher } from "./glob.js";
import { allowedReal, lexicalPath, realChecked, volumeGuard, type VolumeGuard } from "./guard.js";

/** 목록 한 번의 항목 상한. */
export const maxListEntries = 1_000;
/** 탐색 깊이 상한(링크 순환과 별개로 비정상적으로 깊은 트리를 막는다). */
const maxDepth = 64;
/** 한 번의 탐색에서 살펴볼 항목 상한(맞는 파일이 적어도 거대한 트리를 끝없이 돌지 않게). */
const maxScannedEntries = 1_000_000;

const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** 숨김 이름(점으로 시작). */
export const isHiddenName = (name: string): boolean => name.startsWith(".");
/** 포함 glob 중 점으로 시작하는 조각(`.`/`..` 제외)을 직접 적은 것이 있으면 숨김 경로도 탐색한다. */
export const includesHidden = (include: string[]): boolean =>
  include.some((pattern) => pattern.replace(/^(\.\/)+/, "").split("/").some((part) => part.startsWith(".") && part !== "." && part !== ".."));

type Kind = { real: string; dir: boolean; file: boolean; link: boolean };

/**
 * 항목의 종류와 실제 경로. 링크가 아니면 Dirent 만 보고(디스크 호출 없음) 실제 경로 = 부모 실제 경로 + 이름.
 * 링크면 따라가 볼륨 · pgdata 를 검사하고 대상을 stat 한다. 막히거나 깨진 링크면 null, 볼륨 밖이면 "outside".
 */
async function kindOf(guard: VolumeGuard, full: string, entry: Dirent): Promise<Kind | null | "outside"> {
  let link = entry.isSymbolicLink();
  if (!link && !entry.isDirectory() && !entry.isFile()) {
    // 종류를 모르는 항목(DT_UNKNOWN) · 장치 · 소켓 등: lstat 으로 한 번 더 본다.
    const info = await lstat(full).catch(() => null);
    if (info === null) return null;
    if (!info.isSymbolicLink()) return { real: full, dir: info.isDirectory(), file: info.isFile(), link: false };
    link = true;
  }
  if (!link) return { real: full, dir: entry.isDirectory(), file: entry.isFile(), link: false };
  const resolved = await realpath(full).catch(() => null);
  if (resolved === null) return null;
  if (!allowedReal(guard, resolved)) return "outside";
  const info = await stat(resolved).catch(() => null);
  if (info === null) return null;
  return { real: resolved, dir: info.isDirectory(), file: info.isFile(), link: true };
}

/** `GET /dataset-folders` — 한 단계 목록(폴더 먼저, 이름 순). 항목 상한을 넘으면 truncated. 빈 경로는 볼륨 최상위(pgdata 는 보이지 않는다). */
export async function listFolder(ctx: DatasetContext, relative: string): Promise<DatasetFolderListing> {
  const guard = await volumeGuard(ctx.dataDir);
  const { absolute, display } = lexicalPath(guard, relative ?? "", true);
  const real = await realChecked(guard, absolute);
  if (!(await stat(real)).isDirectory()) throw new SourceError("not-a-directory", 400, "path is not a folder");
  const dirs: DatasetFolderEntry[] = [];
  const files: DatasetFolderEntry[] = [];
  for (const entry of (await readdir(real, { withFileTypes: true })).sort(byName)) {
    if (isHiddenName(entry.name)) continue;
    const full = path.join(real, entry.name);
    if (!allowedReal(guard, full)) continue;
    const kind = await kindOf(guard, full, entry);
    if (kind === null || kind === "outside") continue;
    const entryPath = display === "" ? entry.name : `${display}/${entry.name}`;
    if (kind.dir) dirs.push({ name: entry.name, path: entryPath, kind: "dir" });
    else if (kind.file) {
      // 목록은 한 단계라 파일 크기를 보여 준다(파일만 stat).
      const size = (await stat(kind.real).catch(() => null))?.size;
      if (size !== undefined) files.push({ name: entry.name, path: entryPath, kind: "file", size, format: formatOf(entry.name) });
    }
  }
  const entries = [...dirs, ...files];
  return { path: display, entries: entries.slice(0, maxListEntries), truncated: entries.length > maxListEntries };
}

export type FolderWalkOptions = { onSkip?: ReadOptions["onSkip"]; truncate?: boolean; onTruncated?: () => void };

/**
 * 포함 · 제외 glob 에 맞는 파일을 하나씩 내놓는다(깊이 우선, 이름 순). 소비자가 멈추면(break) 탐색도 멈춘다 — 미리보기는 표본이 차면 그만 읽는다.
 * maxFiles 를 넘으면 오류(413 too-many-files) — options.truncate 면 앞 maxFiles 개만 내놓고 onTruncated.
 * include 가 비면 형식을 아는 파일 전부. include 에 맞지만 형식을 모르는 파일은 format null 로 남는다(읽을 때 unsupported 로 건너뜀).
 * 볼륨 밖 · pgdata 를 가리키는 링크는 onSkip(symlink-outside). 파일을 열 때 실제 경로를 다시 검사한다(목록 뒤 링크 교체 차단).
 */
export async function* walkFolderFiles(ctx: DatasetContext, source: FolderSource, maxFiles: number, signal?: AbortSignal, options: FolderWalkOptions = {}): AsyncGenerator<SourceFile> {
  const guard = await volumeGuard(ctx.dataDir);
  const { absolute } = lexicalPath(guard, source.path, false);
  const rootReal = await realChecked(guard, absolute);
  if (!(await stat(rootReal)).isDirectory()) throw new SourceError("not-a-directory", 400, "path is not a folder");
  const include = source.include.filter((pattern) => pattern.trim() !== "").map(globMatcher);
  const exclude = source.exclude.filter((pattern) => pattern.trim() !== "").map(globMatcher);
  const allowHidden = includesHidden(source.include);
  const visited = new Set<string>([rootReal]);
  let scanned = 0;
  let found = 0;
  let full = false;

  const recheck = (opened: string, real: string) => async () => {
    const now = await realpath(opened).catch(() => null);
    if (now !== real || !allowedReal(guard, now)) throw new SourceError("source-changed", 409, `file moved or relinked since listing: ${opened}`);
  };

  async function* walk(dirReal: string, prefix: string, depth: number): AsyncGenerator<SourceFile> {
    if (depth > maxDepth) return;
    for (const entry of (await readdir(dirReal, { withFileTypes: true })).sort(byName)) {
      if (full) return;
      throwIfAborted(signal);
      if (!allowHidden && isHiddenName(entry.name)) continue;
      scanned += 1;
      if (scanned > maxScannedEntries) throw new SourceError("too-many-files", 413, `folder has more than ${maxScannedEntries} entries`);
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const fullPath = path.join(dirReal, entry.name);
      const kind = await kindOf(guard, fullPath, entry);
      if (kind === null) continue;
      if (kind === "outside") {
        options.onSkip?.(relative, "symlink-outside");
        continue;
      }
      if (kind.dir) {
        if (visited.has(kind.real) || exclude.some((matcher) => matcher.dir(relative))) continue;
        visited.add(kind.real);
        yield* walk(kind.real, relative, depth + 1);
        continue;
      }
      if (!kind.file || exclude.some((matcher) => matcher.file(relative))) continue;
      if (include.length > 0 ? !include.some((matcher) => matcher.file(relative)) : formatOf(relative) === null) continue;
      if (found >= maxFiles) {
        if (options.truncate) {
          full = true;
          options.onTruncated?.();
          return;
        }
        throw new SourceError("too-many-files", 413, `folder has more than ${maxFiles} matching files`);
      }
      // 크기는 일치한 파일만 잰다. 그 사이 사라진 파일은 목록에서 뺀다.
      const info = await stat(kind.real).catch(() => null);
      if (info === null || !info.isFile()) continue;
      found += 1;
      yield localFile(kind.real, relative, info.size, recheck(fullPath, kind.real));
    }
  }
  yield* walk(rootReal, "", 0);
}

/** walkFolderFiles 를 끝까지 모은다(빌드의 revision 고정 · 예상 수). */
export async function folderFiles(ctx: DatasetContext, source: FolderSource, maxFiles: number, signal?: AbortSignal, options: FolderWalkOptions = {}): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  for await (const file of walkFolderFiles(ctx, source, maxFiles, signal, options)) out.push(file);
  return out;
}

/**
 * 빌드가 고정한 revision 의 파일 목록을 다시 탐색하지 않고 그대로 SourceFile 로 만든다(재개 · 같은 빌드 안의 두 번째 사용).
 * 순서 · 경로 · 크기는 revision 그대로다. 열 때마다 실제 경로가 볼륨 안 · pgdata 밖인지, 크기가 같은지 다시 보고 아니면 source-changed(409).
 * 출처 경로 자체도 다시 검사한다(링크로 바뀌어 볼륨 밖을 가리키면 거부). 내용은 readDocuments 가 sha256 으로 확인한다.
 */
export async function pinnedFolderFiles(ctx: DatasetContext, source: FolderSource, revision: Extract<SourceRevision, { kind: "files" }>): Promise<SourceFile[]> {
  const guard = await volumeGuard(ctx.dataDir);
  const { absolute } = lexicalPath(guard, source.path, false);
  const rootReal = await realChecked(guard, absolute);
  if (!(await stat(rootReal)).isDirectory()) throw new SourceError("not-a-directory", 400, "path is not a folder");
  return revision.files.map((entry) => {
    const parts = entry.path.split("/");
    if (parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\") || part.includes("\u0000"))) {
      throw new SourceError("source-changed", 409, `invalid path in the pinned revision: ${entry.path}`);
    }
    const opened = path.join(rootReal, ...parts);
    const check = async () => {
      const real = await realpath(opened).catch(() => null);
      if (real === null) throw new SourceError("source-changed", 409, `file removed since the build started: ${entry.path}`);
      if (!allowedReal(guard, real)) throw new SourceError("source-changed", 409, `file moved or relinked since listing: ${entry.path}`);
      const info = await stat(real).catch(() => null);
      if (info === null || !info.isFile()) throw new SourceError("source-changed", 409, `file removed since the build started: ${entry.path}`);
      if (info.size !== entry.size) throw new SourceError("source-changed", 409, `file size changed since the build started: ${entry.path}`);
    };
    return localFile(opened, entry.path, entry.size, check);
  });
}
