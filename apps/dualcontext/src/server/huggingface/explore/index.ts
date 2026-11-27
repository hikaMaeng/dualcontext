// 탐색 화면용 조합: 분할 목록(접근 상태 · 행 수 · 변환본 여부)과 표본 행.
// Hub 정보로 존재 · 비공개 · gated 를 먼저 가리고, 행 수 · 분할은 datasets-server, 안 되면 README configs → 파일 이름 순으로 폴백한다.
import type { HfAccess, HfPreviewResponse, HfSplitsResponse } from "dualcontext_domain/common";
import { HfError } from "../errors/index.js";
import { detectSplits } from "../files/select.js";
import type { FilesContext } from "../files/index.js";
import { repoInfo, resolveUrl } from "../hub/index.js";
import type { HubRepoInfo } from "../hub/parse.js";
import { viewerParquet, viewerRows, viewerSizes, viewerSplits } from "../viewer/index.js";

/** datasets-server 실패 중 폴백할 것(429 는 그대로 던진다). */
const fallbackable = (error: unknown) => error instanceof HfError && error.code !== "rate-limited";

/**
 * 접근 상태. 공개면 public. 토큰이 없으면 none. 그 밖에는 README 가 아닌 파일 하나에 Range 요청을 보내(리다이렉트는 따라가지 않음)
 * 성공이면 granted, GatedRepo 면 그 오류의 access(pending · none).
 */
async function accessOf(ctx: FilesContext, repo: string, info: HubRepoInfo): Promise<HfAccess> {
  if (!info.gated && !info.private) return "public";
  if ((await ctx.http.token()) === "") return "none";
  const file = info.files.find((path) => !/^readme\.md$/i.test(path));
  if (!file) return "granted";
  try {
    const response = await ctx.http.request(resolveUrl(ctx, repo, info.sha, file), "hub", { headers: { range: "bytes=0-0" }, followRedirects: false });
    await response.body?.cancel().catch(() => undefined);
    return "granted";
  } catch (error) {
    if (error instanceof HfError && error.code === "gated") return error.access ?? "none";
    if (error instanceof HfError && error.code === "entry-not-found") return "granted";
    throw error;
  }
}

async function viewerConfigs(ctx: FilesContext, repo: string): Promise<HfSplitsResponse["configs"]> {
  const splits = await viewerSplits(ctx, repo);
  if (splits.length === 0) throw new HfError("viewer-unavailable", "no splits");
  const sizes = await viewerSizes(ctx, repo).catch((error: unknown) => {
    if (fallbackable(error)) return new Map<string, number>();
    throw error;
  });
  const configs: HfSplitsResponse["configs"] = [];
  for (const { config, split } of splits) {
    let entry = configs.find((item) => item.config === config);
    if (!entry) configs.push((entry = { config, splits: [] }));
    entry.splits.push({ split, rows: sizes.get(`${config}\u0000${split}`) ?? null });
  }
  return configs;
}

/** datasets-server 없이: README configs, 없으면 파일 이름의 분할 이름. 행 수는 모른다. */
function fallbackConfigs(info: HubRepoInfo): HfSplitsResponse["configs"] {
  if (info.cardConfigs.length > 0) {
    return info.cardConfigs.map((config) => ({
      config: config.name,
      splits: [...new Set(config.dataFiles.map((entry) => entry.split))].map((split) => ({ split, rows: null }))
    }));
  }
  return [{ config: "default", splits: detectSplits(info.files).map((split) => ({ split, rows: null })) }];
}

/**
 * 고정 revision 의 파일 경로가 Parquet 변환본 모양(`<config>/<split>/*.parquet`, `partial-<split>` 포함)이면 그 하위 집합 · 분할.
 * 아니면 null(원본 파일 저장소의 commit 이다).
 */
function convertedConfigs(files: string[]): HfSplitsResponse["configs"] | null {
  const configs: HfSplitsResponse["configs"] = [];
  for (const path of files) {
    const match = /^([^/]+)\/(?:partial-)?([^/]+)\/[^/]+\.parquet$/i.exec(path);
    if (!match) continue;
    const [, config, split] = match;
    let entry = configs.find((item) => item.config === config);
    if (!entry) configs.push((entry = { config, splits: [] }));
    if (!entry.splits.some((item) => item.split === split)) entry.splits.push({ split, rows: null });
  }
  return configs.length > 0 ? configs : null;
}

/**
 * 분할 목록. revision 을 주고 그것이 지금 main 과 다르면 그 revision 기준으로 답한다: datasets-server 는 지금 main 만 알므로 쓰지 않고,
 * 그 commit 의 파일이 변환본 모양이면 변환본 분할(parquet=true), 아니면 README configs · 파일 이름 폴백(parquet=false, 행 수 모름).
 * 접근 상태 · gated 는 저장소 단위라 main 정보로 판단한다. 응답 revision 은 고정한 commit sha.
 */
export async function splits(ctx: FilesContext, dataset: string, revision?: string): Promise<HfSplitsResponse> {
  const info = await repoInfo(ctx, dataset);
  const access = await accessOf(ctx, dataset, info);
  if (revision && revision !== info.sha) {
    const pinned = await repoInfo(ctx, dataset, revision);
    if (pinned.sha !== info.sha) {
      const converted = convertedConfigs(pinned.files);
      return {
        dataset,
        revision: pinned.sha,
        access,
        gated: info.gated,
        license: pinned.license ?? info.license,
        parquet: converted !== null,
        configs: converted ?? fallbackConfigs(pinned)
      };
    }
  }
  let configs: HfSplitsResponse["configs"];
  try {
    configs = await viewerConfigs(ctx, dataset);
  } catch (error) {
    if (!fallbackable(error)) throw error;
    configs = fallbackConfigs(info);
  }
  let parquet = false;
  try {
    parquet = (await viewerParquet(ctx, dataset)).length > 0;
  } catch (error) {
    if (!fallbackable(error)) throw error;
  }
  return { dataset, revision: info.sha, access, gated: info.gated, license: info.license, parquet, configs };
}

/**
 * datasets-server /rows 표본. 실패하면 Hub 정보로 이유를 다시 가린다: 저장소 문제(auth-required · not-found)는 그 오류,
 * gated 인데 접근이 없으면 gated, 그 밖에는 viewer-unavailable(호출자가 원본 파일 미리보기로 폴백한다).
 */
export async function preview(ctx: FilesContext, request: { dataset: string; config: string; split: string; offset: number; length: number }): Promise<HfPreviewResponse> {
  try {
    return await viewerRows(ctx, request);
  } catch (error) {
    if (!(error instanceof HfError) || error.code !== "viewer-unavailable") throw error;
    const info = await repoInfo(ctx, request.dataset);
    if (info.gated || info.private) {
      const access = await accessOf(ctx, request.dataset, info);
      if (access !== "granted") throw new HfError("gated", "access not granted", error.status, access);
    }
    throw error;
  }
}
