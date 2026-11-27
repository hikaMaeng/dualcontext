// 의미 청킹(선택형, 비동기): 문장 단위를 임베딩해(앞뒤 문장 창을 붙인 벡터) 이웃 거리의 분위수 이상인 곳에서 문단을 나눈다.
// maxTokens · minTokens · 문장 단위 경계 · 문장 단위 겹침은 recursive 와 같은 규칙을 지킨다. 임베딩은 포트(SentenceEmbedder)로 받는다.
// 결정성: 같은 글 · 설정 · 카운터 · (결정적인) 임베딩이면 같은 청크. 거리는 소수 넷째 자리로 반올림해 잡음에 덜 흔들린다.
// 상한: 문서 하나의 문장 단위가 maxUnits 를 넘으면 임베딩하지 않고 recursive 로 처리한다(fallback "too-many-units").
// 비용: 임베딩 글 = 서로 다른 창 글 수(≤ 문장 단위 수), 요청 = ⌈글 수 / batchSize⌉. 벡터는 이 호출 동안만 메모리에 있다(≤ maxUnits 개).
import { countNoOverlap, mergeSmall, overlapStart, type Span } from "../pack/index.js";
import { chunkRecursive } from "../recursive/index.js";
import { countMidSentenceCuts } from "../sentence/index.js";
import type { ChunkOptions, SemanticChunkResult, SemanticControl, SemanticStats, SentenceEmbedder, TokenCounter } from "../types/index.js";
import { breakpoints, cosineDistance, widestGap } from "./breakpoints.js";
import { defaultEmbedBatch, defaultMaxUnits, defaultSemanticOptions } from "./options.js";
import { semanticUnits, windowTexts } from "./units.js";

export { breakpoints, cosineDistance, percentile, widestGap } from "./breakpoints.js";
export { defaultEmbedBatch, defaultMaxUnits, defaultSemanticOptions, semanticLimits, semanticOptionsProblem } from "./options.js";

const HEADING_UNIT = /^#{1,6}\s/;

const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw signal.reason ?? new Error("aborted");
};

/** 문서 하나의 임베딩 글 수 상한 추정(= 문장 단위 수, 임베딩 없이). 미리보기의 예상 호출 수에 쓴다. maxUnits 를 넘으면 0(recursive 로 처리). */
export function semanticInputEstimate(text: string, options: ChunkOptions, counter: TokenCounter, maxUnits = defaultMaxUnits): number {
  if (text.trim() === "") return 0;
  const { units } = semanticUnits(text, options.maxTokens - options.reservedTokens, counter);
  return units.length > maxUnits || units.length < 3 ? 0 : units.length;
}

/** 옵션은 chunkOptionsProblem 으로 검사한 것이라고 본다(chunk/ 의 chunkTextAsync 가 검사한다). */
export async function chunkSemantic(text: string, options: ChunkOptions, counter: TokenCounter, embed: SentenceEmbedder, control: SemanticControl = {}): Promise<SemanticChunkResult> {
  const budget = options.maxTokens - options.reservedTokens;
  const settings = options.semantic ?? defaultSemanticOptions;
  const maxUnits = control.maxUnits ?? defaultMaxUnits;
  const batchSize = Math.max(1, control.batchSize ?? defaultEmbedBatch);
  const stats: SemanticStats = { units: 0, embedInputs: 0, embedCalls: 0, breakpoints: 0, threshold: null, fallback: null };
  throwIfAborted(control.signal);
  const { units, boundaries, render, splitSentences } = semanticUnits(text, budget, counter);
  stats.units = units.length;
  if (units.length > maxUnits || units.length < 3) {
    // 너무 크면(메모리 · 호출 상한) 또는 나눌 거리가 없으면(문장 2개 이하) recursive.
    const result = chunkRecursive(text, options, counter);
    return { ...result, semantic: { ...stats, fallback: units.length > maxUnits ? "too-many-units" : "too-few-units" } };
  }

  // 임베딩: 같은 창 글은 한 번만 보낸다(순서는 처음 나온 순서, 결정적).
  const windows = windowTexts(units, settings.windowSentences, budget, render, counter);
  const order = new Map<string, number>();
  for (const window of windows) if (!order.has(window)) order.set(window, order.size);
  const unique = [...order.keys()];
  const vectors: number[][] = [];
  for (let start = 0; start < unique.length; start += batchSize) {
    throwIfAborted(control.signal);
    const part = unique.slice(start, start + batchSize);
    const result = await embed(part, control.signal);
    stats.embedCalls++;
    if (result.length !== part.length) throw new Error(`embedder returned ${result.length} vectors for ${part.length} inputs`);
    vectors.push(...result);
  }
  throwIfAborted(control.signal);
  stats.embedInputs = unique.length;
  const vectorOf = (i: number) => vectors[order.get(windows[i]) as number];
  const distances = units.slice(0, -1).map((_, i) => cosineDistance(vectorOf(i), vectorOf(i + 1)));
  const forced: number[] = [];
  for (let i = 1; i < units.length; i++) if (HEADING_UNIT.test(render(units[i].start, units[i].end).text)) forced.push(i - 1);
  const { cuts, threshold } = breakpoints(distances, settings.breakpointPercentile, forced);
  stats.breakpoints = cuts.size;
  stats.threshold = threshold;

  // 의미 구간(나눌 곳 사이)마다 예산까지 채우고, 넘치면 앞 절반 뒤쪽에서 거리가 가장 큰 곳에서 끊는다. 겹침은 문장 단위.
  const spans: Span[] = [];
  let overlap: number | null = null;
  let segmentStart = 0;
  for (let i = 0; i < units.length; i++) {
    if (!(cuts.has(i) || i === units.length - 1)) continue;
    const last = i;
    let next = segmentStart;
    while (next <= last) {
      let start = overlap ?? units[next].start;
      const fits = (j: number) => counter.count(render(start, units[j].end).text) <= budget;
      if (start < units[next].start && !fits(next)) start = units[next].start;
      // [next, last] 에서 들어가는 가장 긴 끝(이분 탐색). units[next] 하나는 언제나 들어간다(split 보장).
      let good = next;
      let bad = last + 1;
      if (fits(last)) good = last;
      else {
        bad = last;
        while (bad - good > 1) {
          const mid = (good + bad) >> 1;
          if (fits(mid)) good = mid;
          else bad = mid;
        }
      }
      if (good < last) {
        // 앞 절반은 채우고(토큰 추정 = 단위 토큰 합) 그 뒤에서 거리가 가장 큰 곳.
        let lo = next;
        let sum = units[next].tokens;
        while (lo < good && sum < budget / 2) sum += units[++lo].tokens;
        good = widestGap(distances, Math.min(lo, good), good);
      }
      const rendered = render(start, units[good].end);
      const span = { ...rendered, tokens: counter.count(rendered.text) };
      spans.push(span);
      overlap = overlapStart(text, span.start, span.end, options.overlapTokens, counter, boundaries);
      next = good + 1;
    }
    segmentStart = last + 1;
  }
  const merged = mergeSmall(spans, options.minTokens, budget, render, counter);
  return {
    chunks: merged.map((span, index) => ({ index, text: span.text, tokens: span.tokens, start: span.start, end: span.end })),
    oversized: 0,
    splitSentences,
    midSentenceCuts: countMidSentenceCuts(text, 0, text.length, merged, boundaries),
    noOverlapChunks: countNoOverlap(merged, options.overlapTokens),
    semantic: stats
  };
}
