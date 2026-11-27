// 적재 파일 목록(revision 고정). 순서: datasets-server 의 Parquet 변환본(refs/convert/parquet 커밋 sha 로 고정) → 없으면 저장소 원본 파일(main sha 로 고정).
// revision 을 주면(빌드 재개 · 다시 동기화) 그 커밋의 `<config>/<split>/`(또는 `partial-<split>/`) 아래 Parquet 이 있으면 변환본, 없으면 원본 파일 규칙으로 같은 목록을 다시 만든다.
// 같은 revision 이면 같은 파일 목록 · 같은 순서다(경로 순).
import { HfError } from "../errors/index.js";
import { repoInfo, resolveUrl, treeFiles, type HubContext } from "../hub/index.js";
import type { HubTreeFile } from "../hub/parse.js";
import { viewerParquet, type ViewerContext } from "../viewer/index.js";
import { convertedPath } from "../viewer/parse.js";
import { selectSplitFiles } from "./select.js";
import type { HfDatasetFiles } from "../index.js";

export type FilesContext = HubContext & ViewerContext;

export const convertBranch = "refs/convert/parquet";

const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

async function convertSha(ctx: FilesContext, repo: string, signal?: AbortSignal): Promise<string | null> {
  try {
    return (await repoInfo(ctx, repo, convertBranch, signal)).sha;
  } catch (error) {
    if (error instanceof HfError && error.code === "revision-not-found") return null;
    throw error;
  }
}

/** 변환본 목록. datasets-server 가 못 주면(미지원 · 장애) 빈 목록 — 원본 파일 폴백. 429 는 그대로 던진다(폴백하면 고른 출처가 흔들린다). */
async function viewerParquetFiles(ctx: FilesContext, repo: string, config: string, split: string, signal?: AbortSignal) {
  try {
    return (await viewerParquet(ctx, repo, config, signal)).filter((file) => file.config === config && file.split === split);
  } catch (error) {
    if (error instanceof HfError && error.code !== "rate-limited") return [];
    throw error;
  }
}

async function treeOrEmpty(ctx: FilesContext, repo: string, revision: string, path: string, signal?: AbortSignal): Promise<HubTreeFile[]> {
  try {
    return await treeFiles(ctx, repo, revision, path, signal);
  } catch (error) {
    if (error instanceof HfError && error.code === "entry-not-found") return [];
    throw error;
  }
}

async function parquetAt(ctx: FilesContext, repo: string, sha: string, config: string, split: string, signal?: AbortSignal): Promise<HubTreeFile[]> {
  const files = [...(await treeOrEmpty(ctx, repo, sha, `${config}/${split}`, signal)), ...(await treeOrEmpty(ctx, repo, sha, `${config}/partial-${split}`, signal))];
  return files.filter((file) => file.path.toLowerCase().endsWith(".parquet")).sort(byPath);
}

/** 허깅페이스 데이터셋 한 분할의 적재 파일. */
export async function datasetFiles(ctx: FilesContext, source: { repo: string; config: string; split: string; revision?: string }, signal?: AbortSignal): Promise<HfDatasetFiles> {
  const { repo, config, split } = source;
  const main = await repoInfo(ctx, repo, undefined, signal);
  let result: Pick<HfDatasetFiles, "revision" | "parquet" | "files"> | null = null;

  if (!source.revision) {
    const listed = await viewerParquetFiles(ctx, repo, config, split, signal);
    const sha = listed.length > 0 ? await convertSha(ctx, repo, signal) : null;
    if (sha) {
      const files = listed.map((file) => ({ path: convertedPath(file.url), size: file.size }));
      if (files.every((file) => file.path !== null)) {
        result = { revision: sha, parquet: true, files: files.map((file) => ({ path: file.path as string, url: resolveUrl(ctx, repo, sha, file.path as string), size: file.size })).sort(byPath) };
      }
    }
    if (!result) result = await rawFiles(ctx, repo, main.sha, config, split, main.cardConfigs, signal);
  } else {
    const pinned = source.revision === main.sha ? main : await repoInfo(ctx, repo, source.revision, signal);
    const parquet = await parquetAt(ctx, repo, pinned.sha, config, split, signal);
    result =
      parquet.length > 0
        ? { revision: pinned.sha, parquet: true, files: parquet.map((file) => ({ path: file.path, url: resolveUrl(ctx, repo, pinned.sha, file.path), size: file.size })) }
        : await rawFiles(ctx, repo, pinned.sha, config, split, pinned.cardConfigs, signal);
  }

  // gated · 비공개면 첫 파일로 접근을 미리 확인한다(빌드가 중간에 실패하지 않게). 리다이렉트는 따라가지 않는다.
  if ((main.gated || main.private) && result.files.length > 0) {
    const probe = await ctx.http.request(result.files[0].url, "hub", { method: "GET", headers: { range: "bytes=0-0" }, followRedirects: false, signal });
    await probe.body?.cancel().catch(() => undefined);
  }
  return { ...result, license: main.license, gated: main.gated };
}

async function rawFiles(ctx: FilesContext, repo: string, sha: string, config: string, split: string, cardConfigs: Parameters<typeof selectSplitFiles>[1]["cardConfigs"], signal?: AbortSignal) {
  const selected = selectSplitFiles(await treeFiles(ctx, repo, sha, "", signal), { config, split, cardConfigs });
  if (selected.length === 0) throw new HfError("entry-not-found", `no data files for ${config}/${split}`);
  return { revision: sha, parquet: false, files: selected.map((file) => ({ path: file.path, url: resolveUrl(ctx, repo, sha, file.path), size: file.size })) };
}
