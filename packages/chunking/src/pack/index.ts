// 묶기: 이어진 조각들을 budget 이하의 청크로 탐욕적으로 합치고, 이웃 청크와 overlapTokens 이하로 겹친다.
// 토큰 수는 더해지지 않는다(BPE 경계 병합) — 조각 토큰의 합은 후보 범위 추정에만 쓰고, 판단은 언제나 합친 최종 글을 세서 한다.
// 비용: 청크 하나에 O(log k) 번 센다(k = 후보 조각 수). 겹침 위치는 fitSuffix 로 겹침 길이에 비례해 찾는다.
import { fitSuffix } from "../fit/index.js";
import type { Piece } from "../split/index.js";
import { atomIndexAt, type Atom } from "../structure/index.js";
import type { TokenCounter } from "../types/index.js";
import { trimRange, type Render, type Span } from "./render.js";

export { mergeSmall } from "./merge.js";
export { exactRender, trimmedRender, trimRange, type Render, type Rendered, type Span } from "./render.js";

const isSpaceChar = (char: string) => /\s/.test(char);

/**
 * 앞 청크 [spanStart, spanEnd) 의 끝에서 다음 청크가 시작할 위치(겹침 시작). 겹치지 않으면 null.
 * 낱말 시작으로 당기고(공백 없는 CJK 글은 글자 경계 그대로), 코드 펜스 · 표 행 가운데면 그 덩어리 끝으로 민다.
 * 정리(공백 제거) 뒤의 겹침 글 토큰 수가 overlapTokens 이하임을 확인한 위치만 돌려준다.
 */
export function overlapStart(text: string, spanStart: number, spanEnd: number, overlapTokens: number, counter: TokenCounter, atoms: Atom[]): number | null {
  if (overlapTokens <= 0) return null;
  let p = fitSuffix(text, spanStart, spanEnd, overlapTokens, counter);
  if (p >= spanEnd) return null;
  if (p > 0 && !isSpaceChar(text[p - 1])) {
    // 낱말 가운데: 다음 공백 뒤로. 겹침 구간에 공백이 없으면(CJK) 그대로 둔다.
    const space = text.slice(p, spanEnd).search(/\s\S/);
    if (space >= 0) p += space + 1;
  }
  const atom = atomIndexAt(atoms, p);
  if (atom >= 0) p = atoms[atom].end;
  const [s, e] = trimRange(text, p, spanEnd);
  if (s >= e) return null;
  return counter.count(text.slice(s, e)) <= overlapTokens ? s : null;
}

/**
 * 조각을 청크로 묶는다. 조각 하나는 홀로 budget 이하라고 본다(split 이 보장, 한 코드 포인트가 한도보다 큰 극단만 예외로 그대로 낸다).
 * 겹침을 붙여 한도를 넘으면 그 청크는 겹침 없이 시작한다. 공백뿐인 청크는 버린다.
 */
export function packPieces(text: string, pieces: Piece[], budget: number, overlapTokens: number, render: Render, counter: TokenCounter, atoms: Atom[]): Span[] {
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
    const overlap = rendered.text !== "" ? overlapStart(text, rendered.start, rendered.end, overlapTokens, counter, atoms) : null;
    start = overlap ?? pieces[i].start;
  }
  return spans;
}
