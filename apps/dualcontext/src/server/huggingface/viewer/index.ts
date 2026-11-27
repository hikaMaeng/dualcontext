// datasets-server 호출(datasets-server.huggingface.co). gated · 비공개는 토큰이 있으면 Authorization 으로 접근한다(이 호스트도 토큰 부착 대상).
import type { HfHttp } from "../http/index.js";
import { toParquetFiles, toPreview, toSizes, toSplits, type ViewerParquetFile, type ViewerSplit } from "./parse.js";
import type { HfPreviewResponse } from "dualcontext_domain/common";

export type ViewerContext = { http: HfHttp; viewerUrl: string };

/** /rows 의 length 상한(datasets-server 가 101 이상이면 422). */
export const previewMaxLength = 100;

const query = (params: Record<string, string>) => new URLSearchParams(params).toString();

export async function viewerSplits(ctx: ViewerContext, dataset: string, signal?: AbortSignal): Promise<ViewerSplit[]> {
  return toSplits(await ctx.http.json(`${ctx.viewerUrl}/splits?${query({ dataset })}`, "viewer", { signal }));
}

export async function viewerSizes(ctx: ViewerContext, dataset: string, signal?: AbortSignal): Promise<Map<string, number>> {
  return toSizes(await ctx.http.json(`${ctx.viewerUrl}/size?${query({ dataset })}`, "viewer", { signal }));
}

export async function viewerParquet(ctx: ViewerContext, dataset: string, config?: string, signal?: AbortSignal): Promise<ViewerParquetFile[]> {
  const params: Record<string, string> = { dataset };
  if (config) params.config = config;
  return toParquetFiles(await ctx.http.json(`${ctx.viewerUrl}/parquet?${query(params)}`, "viewer", { signal }));
}

export async function viewerRows(ctx: ViewerContext, request: { dataset: string; config: string; split: string; offset: number; length: number }): Promise<HfPreviewResponse> {
  const offset = Math.max(0, Math.trunc(request.offset) || 0);
  const length = Math.max(1, Math.min(previewMaxLength, Math.trunc(request.length) || previewMaxLength));
  const params = query({ dataset: request.dataset, config: request.config, split: request.split, offset: String(offset), length: String(length) });
  return toPreview(await ctx.http.json(`${ctx.viewerUrl}/rows?${params}`, "viewer"), offset);
}
