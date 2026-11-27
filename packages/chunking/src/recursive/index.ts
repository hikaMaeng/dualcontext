import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

/** 재귀 분할: 문단(빈 줄) → 문장 → 토큰 창 순으로 나눠 maxTokens 이하로 만들고, minTokens 미만 조각은 이웃과 합친다. */
export function chunkRecursive(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  throw new Error("not implemented: chunking/recursive");
}