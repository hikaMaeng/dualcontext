// 묶기: 이어진 조각들을 budget 이하의 청크로 탐욕적으로 합치고, 이웃 청크와 문장 단위로 겹친다.
// 토큰 수는 더해지지 않는다(BPE 경계 병합) — 조각 토큰의 합은 후보 범위 추정에만 쓰고, 판단은 언제나 합친 최종 글을 세서 한다.
// 비용: 청크 하나에 O(log k) 번 센다(k = 후보 조각 수). 겹침은 앞 청크 끝의 문장을 하나씩 늘려 가며 세므로 겹침 길이에 비례한다.
import type { Piece } from "../split/index.js";
import { boundaryRange, type Boundary } from "../sentence/index.js";
import type { TokenCounter } from "../types/index.js";
import { trimRange, type Render, type Span } from "./render.js";

export { mergeSmall } from "./merge.js";
export { exactRender, trimmedRender, trimRange, type Render, type Rendered, type Span } from "./render.js";

/**
 * 앞 청크 [spanStart, spanEnd) 의 끝에서 다음 청크가 시작할 위치(겹침 시작). 겹치지 않으면 null.
 * 겹침은 문장 단위로만 한다: 시작은 언제나 문장 단위 경계(boundaries)이고 문장 가운데에서 시작하지 않는다.
 * - 앞 청크 끝의 온전한 문장들을 overlapTokens 이내에서 가장 많이.
 * - 마지막 문장 하나가 overlapTokens 보다 크면, overlapTokens 의 2배 이하일 때만 그 한 문장을 겹친다(청크 예산은 호출자가 확인).
 * 토큰 수는 정리(공백 제거) 뒤의 겹침 글로 센다.
 */
export function overlapStart(text: string, spanStart: number, spanEnd: number, overlapTokens: number, counter: TokenCounter, boundaries: Boundary[]): number | null {
  if (overlapTokens <= 0) return null;
  const [first, last] = boundaryRange(boundaries, spanStart, spanEnd);
  let best: number | null = null;
  for (let k = last - 1; k >= first; k--) {
    const [s, e] = trimRange(text, boundaries[k].at, spanEnd);
    if (s >= e) continue;
    const tokens = counter.count(text.slice(s, e));
    if (tokens <= overlapTokens) {
      best = s;
      continue;
    }
    if (best === null && tokens <= overlapTokens * 2) return s;
    break;
  }
  return best;
}

/**
 * 조각을 청크로 묶는다. 조각 하나는 홀로 budget 이하라고 본다(split 이 보장, 한 코드 포인트가 한도보다 큰 극단만 예외로 그대로 낸다).
 * 겹침을 붙여 한도를 넘으면 그 청크는 겹침 없이 시작한다. 공백뿐인 청크는 버린다.
 */
export function packPieces(text: string, pieces: Piece[], budget: number, overlapTokens: number, render: Render, counter: TokenCounter, boundaries: Boundary[]): Span[] {
  const spans: Span[] = [];
  const n = pieces.length;
  let i = 0;
  let start = n > 0 ? pieces[0].start : 0;
  while (i < n) {
    const fits = (j: number) => counter.count(render(start, pieces[j].end).text) <= budget;
    if (start < pieces[i].start && !fits(i)) start = pieces[i].start;
    // 후보 범위: 조각 토큰 합이 budget 을 조금 넘는 곳까지(합은 추정일 뿐이다).
    let estimate = pieces[i].tokens;
    let hi = i;
    while (hi + 1 < n && estimate + pieces[hi + 1].tokens <= budget * 1.15 + 4) estimate += pieces[++hi].tokens;
    let good = i;
    let bad = n;
    const probe = Math.max(i + 1, hi);
    if (probe < n) {
      if (fits(probe)) {
        good = probe;
        for (let step = 1; ; step *= 2) {
          const next = good + step;
          if (next >= n) break;
          if (fits(next)) good = next;
          else {
            bad = next;
            break;
          }
        }
      } else bad = probe;
    }
    while (bad - good > 1) {
      const mid = (good + bad) >> 1;
      if (fits(mid)) good = mid;
      else bad = mid;
    }
    const rendered = render(start, pieces[good].end);
    if (rendered.text !== "") spans.push({ ...rendered, tokens: counter.count(rendered.text) });
    i = good + 1;
    if (i >= n) break;
    const overlap = rendered.text !== "" ? overlapStart(text, rendered.start, rendered.end, overlapTokens, counter, boundaries) : null;
    start = overlap ?? pieces[i].start;
  }
  return spans;
}

/** overlapTokens > 0 인데 앞 청크와 겹치지 않는 청크 수(첫 청크 제외). */
export function countNoOverlap(spans: { start: number; end: number }[], overlapTokens: number): number {
  if (overlapTokens <= 0) return 0;
  let count = 0;
  for (let k = 1; k < spans.length; k++) if (spans[k].start >= spans[k - 1].end) count++;
  return count;
}
