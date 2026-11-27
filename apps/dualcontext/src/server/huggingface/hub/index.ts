// Hub API 호출(huggingface.co). 응답 모양 근거는 parse.ts 머리말.
import type { HfSearchResponse, HfVerifyResult } from "dualcontext_domain/common";
import { HfError } from "../errors/index.js";
import { modelJsonMaxBytes, readJsonCapped } from "../http/body.js";
import type { HfHttp } from "../http/index.js";
import { encodePath, encodeSegment, isRepoId, toRepoInfo, toSearchItem, toTreeFiles, toVerifyResult, type HubRepoInfo, type HubTreeFile } from "./parse.js";

export type HubContext = { http: HfHttp; hubUrl: string };

/** 한 번에 모으는 tree 항목 상한(페이지당 1,000개). 폴더 출처 상한(20,000)과 맞춘다. */
export const treeLimit = 20_000;

export function assertRepoId(repo: string): void {
  if (!isRepoId(repo)) throw new HfError("bad-request", "invalid repository id");
}

/** 데이터셋 정보. revision 을 주면 그 revision(브랜치 · 태그 · sha)의 정보와 sha. */
export async function repoInfo(ctx: HubContext, repo: string, revision?: string, signal?: AbortSignal): Promise<HubRepoInfo> {
  assertRepoId(repo);
  const path = revision ? `/api/datasets/${encodePath(repo)}/revision/${encodeSegment(revision)}` : `/api/datasets/${encodePath(repo)}`;
  const info = toRepoInfo(await ctx.http.json(`${ctx.hubUrl}${path}`, "hub", { signal }));
  if (!info.sha) throw new HfError("upstream", "repository info without sha");
  return info;
}

/** revision 아래 path(없으면 저장소 전체)의 파일 목록(재귀). */
export async function treeFiles(ctx: HubContext, repo: string, revision: string, path: string, signal?: AbortSignal): Promise<HubTreeFile[]> {
  assertRepoId(repo);
  const sub = path ? `/${encodePath(path)}` : "";
  const entries = await ctx.http.pages<unknown>(`${ctx.hubUrl}/api/datasets/${encodePath(repo)}/tree/${encodeSegment(revision)}${sub}?recursive=true`, "hub", treeLimit, signal);
  return toTreeFiles(entries);
}

/** 저장소 파일의 내려받기 주소(revision 고정). */
export const resolveUrl = (ctx: HubContext, repo: string, revision: string, path: string): string =>
  `${ctx.hubUrl}/datasets/${encodePath(repo)}/resolve/${encodeSegment(revision)}/${encodePath(path)}`;

export async function whoami(ctx: HubContext): Promise<HfVerifyResult> {
  if ((await ctx.http.token()) === "") return { ok: false, error: "no-token" };
  try {
    return toVerifyResult(await ctx.http.json(`${ctx.hubUrl}/api/whoami-v2`, "hub"));
  } catch (error) {
    if (error instanceof HfError) return { ok: false, error: error.code };
    throw error;
  }
}

/** 데이터셋 검색. 검색어가 비면 내려받기 순. limit 은 1~50. */
export async function search(ctx: HubContext, query: string, limit: number): Promise<HfSearchResponse> {
  const params = new URLSearchParams({ limit: String(Math.max(1, Math.min(50, Math.trunc(limit) || 20))) });
  const q = query.trim();
  if (q) params.set("search", q);
  else {
    params.set("sort", "downloads");
    params.set("direction", "-1");
  }
  const raw = await ctx.http.json<unknown>(`${ctx.hubUrl}/api/datasets?${params}`, "hub");
  const items = (Array.isArray(raw) ? raw : []).map(toSearchItem).filter((item) => item !== null);
  return { items };
}

/** 모델 저장소 main 의 JSON 파일. 파일이 없으면 null. 저장소가 없거나 gated 접근이 안 되면 HfError. */
export async function modelJson(ctx: HubContext, model: string, file: string, signal?: AbortSignal): Promise<unknown | null> {
  assertRepoId(model);
  if (!file || file.split("/").some((part) => part === ".." || part === "")) throw new HfError("bad-request", "invalid file path");
  try {
    const response = await ctx.http.request(`${ctx.hubUrl}/${encodePath(model)}/resolve/main/${encodePath(file)}`, "hub", { signal });
    // 크기 상한(body.ts): Content-Length 와 실제로 읽은 바이트 둘 다 본다. tokenizer.json 은 수 MB ~ 수십 MB 다.
    return await readJsonCapped(response, modelJsonMaxBytes);
  } catch (error) {
    if (error instanceof HfError && error.code === "entry-not-found") return null;
    if (error instanceof SyntaxError) throw new HfError("upstream", "file is not json");
    throw error;
  }
}
