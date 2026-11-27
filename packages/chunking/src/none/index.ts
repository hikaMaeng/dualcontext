import { trimRange } from "../pack/index.js";
import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

/** 입력 하나 = 청크 하나(앞뒤 공백 정리). maxTokens(+ reservedTokens)를 넘으면 자르지 않고 `oversized` 에 센다. 빈 글은 청크 0개. */
export function chunkNone(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  const [start, end] = trimRange(text, 0, text.length);
  const empty = { splitSentences: 0, midSentenceCuts: 0, noOverlapChunks: 0 };
  if (start >= end) return { chunks: [], oversized: 0, ...empty };
  const body = text.slice(start, end);
  const tokens = counter.count(body);
  return { chunks: [{ index: 0, text: body, tokens, start, end }], oversized: tokens + options.reservedTokens > options.maxTokens ? 1 : 0, ...empty };
}
