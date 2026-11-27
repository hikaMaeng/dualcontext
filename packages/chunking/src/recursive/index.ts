import { countNoOverlap, mergeSmall, packPieces, trimmedRender } from "../pack/index.js";
import { countMidSentenceCuts, sentenceBoundaries } from "../sentence/index.js";
import { splitPieces } from "../split/index.js";
import { findAtoms } from "../structure/index.js";
import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

/**
 * 재귀 분할: 문단(빈 줄) → 문장 단위(sentence/) 로 나눠 maxTokens 까지 묶고, minTokens 미만 조각은 이웃과 합친다.
 * 청크의 시작 · 끝과 겹침 시작은 문장 단위 경계다. 홀로 한도를 넘는 단위만 줄 → 절 → 낱말 → 토큰 창으로 자른다.
 */
export function chunkRecursive(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  const budget = options.maxTokens - options.reservedTokens;
  const render = trimmedRender(text, () => "");
  const boundaries = sentenceBoundaries(text, 0, text.length, findAtoms(text, 0, text.length));
  const { pieces, splitSentences } = splitPieces(text, 0, text.length, budget, render, counter, boundaries);
  const spans = mergeSmall(packPieces(text, pieces, budget, options.overlapTokens, render, counter, boundaries), options.minTokens, budget, render, counter);
  return {
    chunks: spans.map((span, index) => ({ index, text: span.text, tokens: span.tokens, start: span.start, end: span.end })),
    oversized: 0,
    splitSentences,
    midSentenceCuts: countMidSentenceCuts(text, 0, text.length, spans, boundaries),
    noOverlapChunks: countNoOverlap(spans, options.overlapTokens)
  };
}
