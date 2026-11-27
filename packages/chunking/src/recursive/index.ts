import { mergeSmall, packPieces, trimmedRender } from "../pack/index.js";
import { splitPieces } from "../split/index.js";
import { findAtoms } from "../structure/index.js";
import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

/** 재귀 분할: 문단(빈 줄) → 줄 → 문장 → 낱말 → 토큰 창 순으로 나눠 maxTokens 이하로 만들고, minTokens 미만 조각은 이웃과 합친다. */
export function chunkRecursive(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  const budget = options.maxTokens - options.reservedTokens;
  const render = trimmedRender(text, () => "");
  const atoms = findAtoms(text, 0, text.length);
  const pieces = splitPieces(text, 0, text.length, budget, render, counter, atoms);
  const spans = mergeSmall(packPieces(text, pieces, budget, options.overlapTokens, render, counter, atoms), options.minTokens, budget, render, counter);
  return { chunks: spans.map((span, index) => ({ index, text: span.text, tokens: span.tokens, start: span.start, end: span.end })), oversized: 0 };
}
