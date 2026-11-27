import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

/** 토큰 고정 창: maxTokens - reservedTokens 토큰씩, 이웃과 overlapTokens 겹친다. 위치는 `fit` 의 이분 탐색으로 찾는다. */
export function chunkByTokens(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  throw new Error("not implemented: chunking/token");
}