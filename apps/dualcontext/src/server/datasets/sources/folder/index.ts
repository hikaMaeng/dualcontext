// 폴더 출처(담당 C): 볼륨 안 경로(`workspace/<project>/docs`)와 포함 · 제외 glob. 읽기 전용 bind mount 를 재사용한다.
// 심볼릭 링크는 실제 경로를 다시 검사해 볼륨 밖 · pgdata 를 막는다. 경로 검증은 collect/folder 의 resolveVolumeFolder 와 같은 규칙.
// 순서: 폴더마다 이름(UTF-16 코드 단위) 순으로 깊이 우선 — 같은 트리면 언제나 같은 순서다(빌드 재개 기준). 같은 실제 폴더는 한 번만 들어간다(링크 순환 차단).
// 숨김 경로(점으로 시작하는 이름: .git · .env · .ssh …)는 기본으로 목록 · 탐색 · 미리보기에서 뺀다. 포함 glob 이 점 조각을 직접 적으면(`.github/**`) 그 탐색에서만 들어간다.
import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { DatasetFolderEntry, DatasetFolderListing, FolderSource } from "dualcontext_domain/common";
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

/** 항목이 가리키는 실제 대상(링크면 따라가 검사). 막히거나 깨진 링크면 null. */
async function targetOf(guard: VolumeGuard, full: string, link: boolean): Promise<{ real: string; dir: boolean; file: boolean; size: number } | null | "outside"> {
  let real = full;
  if (link) {
    const resolved = await realpath(full).catch(() => null);
    if (resolved === null) return null;
    if (!allowedReal(guard, resolved)) return "outside";
    real = resolved;
  }
  const info = await stat(real).catch(() => null);
  if (info === null) return null;
  return { real, dir: info.isDirectory(), file: info.isFile(), size: info.size };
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
    const target = await targetOf(guard, full, entry.isSymbolicLink());
    if (target === null || target === "outside") continue;
    const entryPath = display === "" ? entry.name : `${display}/${entry.name}`;
    if (target.dir) dirs.push({ name: entry.name, path: entryPath, kind: "dir" });
    else if (target.file) files.push({ name: entry.name, path: entryPath, kind: "file", size: target.size, format: formatOf(entry.name) });
  }
  const entries = [...dirs, ...files];
  return { path: display, entries: entries.slice(0, maxListEntries), truncated: entries.length > maxListEntries };
}

/**
 * 포함 · 제외 glob 에 맞는 파일(깊이 우선, 이름 순). maxFiles 를 넘으면 오류(413 too-many-files) — options.truncate 면 앞 maxFiles 개만(미리보기).
 * include 가 비면 형식을 아는 파일 전부. include 에 맞지만 형식을 모르는 파일은 format null 로 남는다(읽을 때 unsupported 로 건너뜀).
 * 볼륨 밖 · pgdata 를 가리키는 링크는 onSkip(symlink-outside). 파일을 열 때 실제 경로를 다시 검사한다(목록 뒤 링크 교체 차단).
 */
export async function folderFiles(
  ctx: DatasetContext,
  source: FolderSource,
  maxFiles: number,
  signal?: AbortSignal,
  options: { onSkip?: ReadOptions["onSkip"]; truncate?: boolean; onTruncated?: () => void } = {}
): Promise<SourceFile[]> {
  const guard = await volumeGuard(ctx.dataDir);
  const { absolute } = lexicalPath(guard, source.path, false);
  const rootReal = await realChecked(guard, absolute);
  if (!(await stat(rootReal)).isDirectory()) throw new SourceError("not-a-directory", 400, "path is not a folder");
  const include = source.include.filter((pattern) => pattern.trim() !== "").map(globMatcher);
  const exclude = source.exclude.filter((pattern) => pattern.trim() !== "").map(globMatcher);
  const allowHidden = includesHidden(source.include);
  const visited = new Set<string>([rootReal]);
  const out: SourceFile[] = [];
  let scanned = 0;
  let full = false;

  const recheck = (opened: string, real: string) => async () => {
    const now = await realpath(opened).catch(() => null);
    if (now !== real || !allowedReal(guard, now)) throw new SourceError("source-changed", 409, `file moved or relinked since listing: ${opened}`);
  };

  const walk = async (dirReal: string, prefix: string, depth: number): Promise<void> => {
    if (depth > maxDepth) return;
    for (const entry of (await readdir(dirReal, { withFileTypes: true })).sort(byName)) {
      if (full) return;
      throwIfAborted(signal);
      if (!allowHidden && isHiddenName(entry.name)) continue;
      scanned += 1;
      if (scanned > maxScannedEntries) throw new SourceError("too-many-files", 413, `folder has more than ${maxScannedEntries} entries`);
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const fullPath = path.join(dirReal, entry.name);
      const target = await targetOf(guard, fullPath, entry.isSymbolicLink());
      if (target === null) continue;
      if (target === "outside") {
        options.onSkip?.(relative, "symlink-outside");
        continue;
      }
      if (target.dir) {
        if (visited.has(target.real) || exclude.some((matcher) => matcher.dir(relative))) continue;
        visited.add(target.real);
        await walk(target.real, relative, depth + 1);
        continue;
      }
      if (!target.file || exclude.some((matcher) => matcher.file(relative))) continue;
      if (include.length > 0 ? !include.some((matcher) => matcher.file(relative)) : formatOf(relative) === null) continue;
      if (out.length >= maxFiles) {
        if (options.truncate) {
          full = true;
          options.onTruncated?.();
          return;
        }
        throw new SourceError("too-many-files", 413, `folder has more than ${maxFiles} matching files`);
      }
      out.push(localFile(target.real, relative, target.size, recheck(fullPath, target.real)));
    }
  };
  await walk(rootReal, "", 0);
  return out;
}
