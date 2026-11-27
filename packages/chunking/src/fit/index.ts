import type { TokenCounter } from "../types/index.js";
import { nextBoundary, nextCodePoint, snapDown, snapUp } from "./boundary.js";

export { isBoundary, nextBoundary, nextCodePoint, snapDown, snapUp } from "./boundary.js";

/**
 * `[from, end)` 안에서 `fits(to)` 가 참인 가장 큰 `to` 를 찾는다(문자 경계만). `fits(from)` 은 참으로 본다(빈 글).
 * 토큰 수는 위치에 대해 단조가 아닐 수 있으므로(BPE 병합) "참으로 확인한 위치" 만 돌려준다: 결과는 항상 fits 를 만족한다.
 *
 * 비용: 추정 위치 `guess` 에서 시작해 앞뒤로 걸음을 두 배씩 늘려 구간을 잡고(galloping) 그 안을 이분 탐색한다.
 * 탐사 한 번의 비용이 `to - from` 에 비례하므로 한 번 맞춤의 비용은 O(w log w)(w = 결과 길이 근처)이고 `end` 까지의 남은 글 길이와 무관하다.
 * 그래서 문서 전체를 창으로 자르는 비용이 O(n log w) 이다(남은 글 전체를 상한으로 이분 탐색하면 O(n²/w) 가 된다).
 * `known`(선택): 이미 들어간다고 확인한 위치. 결과는 이보다 작지 않다(겹친 다음 창이 앞 창보다 먼저 끝나지 않게).
 */
export function fitEnd(text: string, from: number, end: number, fits: (to: number) => boolean, guess: number, known = from): number {
  if (known >= end) return known;
  // p 이하 · floor 초과인 가장 큰 경계(end 는 언제나 경계로 본다). 없으면 floor.
  const at = (p: number, floor: number) => (p >= end ? end : snapDown(text, p, floor));
  let good = known;
  let bad = end + 1;
  let step = Math.max(8, (guess - from) >> 4);
  const first = at(Math.max(known + 1, guess), known);
  if (first > known && !fits(first)) {
    // 추정이 너무 길다: 아래로 걸음을 두 배씩.
    bad = first;
    for (;;) {
      const probe = at(bad - step, known);
      if (probe <= known) break;
      if (fits(probe)) {
        good = probe;
        break;
      }
      bad = probe;
      step *= 2;
    }
  } else {
    // 추정이 들어간다(또는 경계가 없었다): 위로 걸음을 두 배씩. 경계가 없는 걸음은 건너뛰고 더 멀리 본다.
    if (first > known) good = first;
    for (;;) {
      if (good >= end) return end;
      const probe = at(good + step, good);
      step *= 2;
      if (probe <= good) continue;
      if (fits(probe)) good = probe;
      else {
        bad = probe;
        break;
      }
    }
  }
  // (good, bad) 를 이분 탐색. good 은 확인된 위치, bad 는 확인된 실패 위치다.
  while (bad - good > 1) {
    const half = good + ((bad - good) >> 1);
    let mid = at(half, good);
    if (mid <= good) {
      // (good, half] 에 경계가 없다: half 위쪽의 경계.
      mid = snapUp(text, half, bad);
      if (mid >= bad) break;
    }
    if (fits(mid)) good = mid;
    else bad = mid;
  }
  return good;
}

/**
 * `text[from..]` 에서 토큰 수가 `maxTokens` 이하인 가장 긴 앞부분의 끝 위치(배타)를 돌려준다.
 * 토크나이저에 인코딩 위치가 없으므로 문자 위치를 탐색하며 센다(fitEnd). 서로게이트 쌍 · 결합 문자 가운데서 끊지 않는다.
 * 한 글자도 들어가지 않으면(한 글자가 maxTokens 보다 크면) 최소 한 글자(코드 포인트)를 담는다.
 * `end`(선택): 이 위치를 넘지 않는다. `guess`(선택): 결과 위치 추정(이전 창의 글자/토큰 비율로 주면 탐사가 준다).
 */
export function fitPrefix(text: string, from: number, maxTokens: number, counter: TokenCounter, end = text.length, guess = from + maxTokens * 3): number {
  if (from >= end) return from;
  const to = fitEnd(text, from, end, (to) => counter.count(text.slice(from, to)) <= maxTokens, guess);
  return to > from ? to : Math.min(end, nextCodePoint(text, from));
}

/**
 * `[start, end)` 의 뒷부분 중 토큰 수가 `maxTokens` 이하인 가장 긴 것의 시작 위치. 결과는 `start` 보다 크다(겹침이 창 전체가 되지 않는다).
 * 아무것도 들어가지 않으면 `end`(겹침 없음).
 */
export function fitSuffix(text: string, start: number, end: number, maxTokens: number, counter: TokenCounter): number {
  if (maxTokens <= 0 || end <= start) return end;
  const floor = nextBoundary(text, start, end);
  if (floor >= end) return end;
  const fits = (from: number) => from >= end || counter.count(text.slice(from, end)) <= maxTokens;
  // 뒤에서부터 걸음을 두 배씩: 겹침은 짧으므로 탐사 비용이 겹침 길이에 비례한다.
  let good = end;
  let bad = floor - 1;
  for (let step = Math.max(8, maxTokens * 2); ; step *= 2) {
    const probe = snapUp(text, Math.max(floor, end - step), end);
    if (probe >= good) break;
    if (fits(probe)) {
      good = probe;
      if (probe <= floor) return floor;
    } else {
      bad = probe;
      break;
    }
  }
  while (good - bad > 1) {
    const mid = snapUp(text, Math.max(floor, bad + ((good - bad) >> 1)), good);
    if (mid >= good) break;
    if (fits(mid)) good = mid;
    else bad = mid;
  }
  return good;
}
