import { fitEnd, fitSuffix, nextCodePoint } from "../fit/index.js";
import { countNoOverlap, exactRender, mergeSmall, type Span } from "../pack/index.js";
import { countMidSentenceCuts, sentenceBoundaries } from "../sentence/index.js";
import { findAtoms } from "../structure/index.js";
import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

/**
 * 토큰 고정 창: maxTokens - reservedTokens 토큰씩, 이웃과 overlapTokens 이하로 겹친다. 위치는 `fit` 의 galloping 이분 탐색으로 찾는다.
 * 청크 글은 원문 구간 그대로다(공백도 정리하지 않는다). 공백뿐인 창은 버린다.
 * 고정 창이라 문장 가운데에서 끊길 수 있다: 그 수를 midSentenceCuts 로 알린다(문장 단위 경계는 sentence/ 로 센다).
 */
export function chunkByTokens(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  const budget = options.maxTokens - options.reservedTokens;
  const spans: Span[] = [];
  let guess = budget * 3;
  // known: 앞 창의 끝. 겹침 [start, known) 은 overlapTokens(< budget) 이하로 확인됐으므로 새 창은 그보다 먼저 끝나지 않는다.
  let known = 0;
  for (let start = 0; start < text.length; ) {
    let end = fitEnd(text, start, text.length, (to) => counter.count(text.slice(start, to)) <= budget, start + guess, Math.max(start, known));
    // 한 글자 묶음도 들어가지 않으면 코드 포인트 하나(결합 문자 묶음이 한도보다 큰 극단).
    if (end <= start) end = nextCodePoint(text, start);
    if (end <= known && start < known) {
      // 겹침을 붙이면 한 글자도 더 들어가지 않는다: 이 창은 겹침 없이 앞 창의 끝에서 시작한다.
      start = known;
      continue;
    }
    const body = text.slice(start, end);
    if (body.trim() !== "") spans.push({ start, end, text: body, tokens: counter.count(body) });
    if (end >= text.length) break;
    guess = end - start;
    known = end;
    // 겹침 시작은 start 보다 크다(fitSuffix 보장): 언제나 앞으로 간다.
    start = options.overlapTokens > 0 ? fitSuffix(text, start, end, options.overlapTokens, counter) : end;
  }
  const merged = mergeSmall(spans, options.minTokens, budget, exactRender(text), counter);
  const boundaries = sentenceBoundaries(text, 0, text.length, findAtoms(text, 0, text.length));
  return {
    chunks: merged.map((span, index) => ({ index, text: span.text, tokens: span.tokens, start: span.start, end: span.end })),
    oversized: 0,
    splitSentences: 0,
    midSentenceCuts: countMidSentenceCuts(text, 0, text.length, merged, boundaries),
    noOverlapChunks: countNoOverlap(merged, options.overlapTokens)
  };
}
