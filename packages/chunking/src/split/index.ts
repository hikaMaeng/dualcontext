// 재귀 분할: 구간을 문단 → 줄 → 문장 → 낱말 → 토큰 창 순으로, 각 조각의 (최종 글) 토큰 수가 budget 이하가 될 때까지 나눈다.
// 조각은 빈틈없이 이어져 구간을 덮는다(구분자는 앞 조각에 붙는다). 묶기(pack)가 조각을 다시 budget 까지 합친다.
// 비용: 단계마다 글을 한 번씩 센다(O(n · 단계 수)). 토큰 창은 fitEnd 의 galloping 으로 O(n log w).
import { fitEnd, nextCodePoint } from "../fit/index.js";
import type { Render } from "../pack/render.js";
import { atomIndexAt, type Atom } from "../structure/index.js";
import type { TokenCounter } from "../types/index.js";

export type Piece = { start: number; end: number; tokens: number };

/** 단계별 구분자. 자르는 위치는 일치의 끝(구분자는 앞 조각 몫). */
const LEVELS: RegExp[] = [
  // 문단: 빈 줄(공백만 있는 줄 포함)
  /\n[ \t\r]*\n\s*/g,
  // 줄
  /\n/g,
  // 문장: 마침표류 + 닫는 따옴표 · 괄호 + 공백, 또는 CJK 마침표(뒤 공백 없어도 됨)
  /[.!?…]+["'”’)\]」』]*\s+|[。！？]+["'”’)\]」』]*\s*/g,
  // 낱말: 공백 묶음
  /\s+/g
];

export function splitPieces(text: string, from: number, to: number, budget: number, render: Render, counter: TokenCounter, atoms: Atom[]): Piece[] {
  const measure = (start: number, end: number) => counter.count(render(start, end).text);
  // 덩어리가 한도 안에 드는지(덩어리마다 한 번만 센다). 키 = atoms 순번, 수명 = 이 호출.
  const atomFits = new Map<number, boolean>();
  const insideFittingAtom = (p: number) => {
    const index = atomIndexAt(atoms, p);
    if (index < 0) return false;
    let fits = atomFits.get(index);
    if (fits === undefined) {
      fits = measure(atoms[index].start, atoms[index].end) <= budget;
      atomFits.set(index, fits);
    }
    return fits;
  };
  const pieces: Piece[] = [];

  const windows = (start: number, end: number) => {
    let guess = start + budget * 3;
    for (let s = start; s < end; ) {
      let e = fitEnd(text, s, end, (to) => measure(s, to) <= budget, guess);
      // 한 글자 묶음도 들어가지 않으면 코드 포인트 하나(결합 문자 묶음이 한도보다 큰 극단).
      if (e <= s) e = Math.min(end, nextCodePoint(text, s));
      pieces.push({ start: s, end: e, tokens: measure(s, e) });
      guess = e + (e - s);
      s = e;
    }
  };

  const split = (start: number, end: number, level: number, tokens: number) => {
    if (tokens <= budget) {
      pieces.push({ start, end, tokens });
      return;
    }
    if (level >= LEVELS.length) {
      windows(start, end);
      return;
    }
    const cuts: number[] = [];
    for (const match of text.slice(start, end).matchAll(LEVELS[level])) {
      const p = start + (match.index as number) + match[0].length;
      if (p > start && p < end && !insideFittingAtom(p)) cuts.push(p);
    }
    if (cuts.length === 0) {
      split(start, end, level + 1, tokens);
      return;
    }
    let s = start;
    for (const p of [...cuts, end]) {
      split(s, p, level + 1, measure(s, p));
      s = p;
    }
  };

  if (from < to) split(from, to, 0, measure(from, to));
  return pieces;
}
