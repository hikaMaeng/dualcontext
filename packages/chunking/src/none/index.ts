import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

/** 입력 하나 = 청크 하나. maxTokens(+ reservedTokens)를 넘으면 자르지 않고 `oversized` 에 센다. 빈 글은 청크 0개. */
export function chunkNone(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  throw new Error("not implemented: chunking/none");
}