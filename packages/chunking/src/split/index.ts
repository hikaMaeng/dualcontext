// 재귀 분할: 구간을 문단 → 문장 단위 → (한도를 넘는 단위만) 줄 → 단위 안 문장 끝 → 절 → 낱말 → 토큰 창 순으로, 각 조각의 (최종 글) 토큰 수가 budget 이하가 될 때까지 나눈다.
// 문단 · 문장 단위 경계는 sentence/ 가 정한다(접힌 줄바꿈은 경계가 아니고, 목록 · 제목 · 표 · 대화의 줄은 경계다).
// 줄 이하 단계는 홀로 한도를 넘는 문장 단위(긴 문장, 큰 코드 블록 · 표 행) 안에서만 쓰고, 그런 단위 수를 splitSentences 로 센다.
// 조각은 빈틈없이 이어져 구간을 덮는다(구분자는 앞 조각에 붙는다). 묶기(pack)가 조각을 다시 budget 까지 합친다.
// 비용: 단계마다 글을 한 번씩 센다(O(n · 단계 수)). 토큰 창은 fitEnd 의 galloping 으로 O(n log w).
import { fitEnd, nextCodePoint } from "../fit/index.js";
import type { Render } from "../pack/render.js";
import { boundaryRange, lowerBound, sentenceEnds, skipSpace, type Boundary } from "../sentence/index.js";
import type { TokenCounter } from "../types/index.js";

/** 조각 하나. sentenceStart = 시작이 문장 단위 경계(또는 구간 시작)인지. */
export type Piece = { start: number; end: number; tokens: number; sentenceStart: boolean };

export type SplitResult = {
  pieces: Piece[];
  /** 홀로 budget 을 넘어 문장 단위 가운데를 자른 단위 수(긴 문장 · 큰 코드 블록 · 큰 표 행). */
  splitSentences: number;
};

/**
 * 문장 단위보다 작은 단계(한도를 넘는 단위 안에서만). 정규식이면 자르는 위치는 일치의 끝.
 * "inner" 는 단위 안의 문장 끝(sentenceEnds 뒤 공백 건너뜀): 큰 표 행 · 코드 블록은 덩어리라 문장 경계가 없으므로, 절보다 먼저 칸 안의 문장 끝에서 자른다.
 */
const SUB_LEVELS: (RegExp | "inner")[] = [
  // 줄(접힌 줄 · 코드 줄)
  /\n[ \t]*/g,
  // 단위 안의 문장 끝(큰 표 행의 칸 안 문장 등)
  "inner",
  // 절: 쉼표 · 세미콜론 · 콜론(라틴은 뒤 공백, CJK 쉼표류는 공백 없이)
  /[,;:]["'”’)\]」』]*\s+|[，、；：]["'”’)\]」』]*\s*/g,
  // 낱말: 공백 묶음
  /\s+/g
];

/** 단계 번호: 0 문단, 1 문장 단위, 2.. SUB_LEVELS. */
const SENTENCE_LEVEL = 1;
const LAST_LEVEL = SENTENCE_LEVEL + SUB_LEVELS.length;

/**
 * [from, to) 를 조각으로 나눈다. boundaries = sentenceBoundaries(text, from', to', atoms) 의 결과(이 구간 밖 경계는 무시한다).
 * units = true 면 한도 안에 들어도 문장 단위까지 내려간다(의미 청킹의 단위). 아니면 한도 안에 드는 구간은 그대로 둔다.
 */
export function splitPieces(text: string, from: number, to: number, budget: number, render: Render, counter: TokenCounter, boundaries: Boundary[], units = false): SplitResult {
  const measure = (start: number, end: number) => counter.count(render(start, end).text);
  const pieces: Piece[] = [];
  // 경계인지: 이분 탐색(절마다 부르는 markdown 에서 전체 경계로 Set 을 만들면 절 수 × 경계 수가 된다).
  const isBoundary = (p: number) => boundaries[lowerBound(boundaries, p)]?.at === p;
  let splitSentences = 0;
  const add = (start: number, end: number, tokens: number) => pieces.push({ start, end, tokens, sentenceStart: start === from || isBoundary(start) });

  const windows = (start: number, end: number) => {
    let guess = start + budget * 3;
    for (let s = start; s < end; ) {
      let e = fitEnd(text, s, end, (to) => measure(s, to) <= budget, guess);
      // 한 글자 묶음도 들어가지 않으면 코드 포인트 하나(결합 문자 묶음이 한도보다 큰 극단).
      if (e <= s) e = Math.min(end, nextCodePoint(text, s));
      add(s, e, measure(s, e));
      guess = e + (e - s);
      s = e;
    }
  };

  const cutsAt = (start: number, end: number, level: number): number[] => {
    if (level <= SENTENCE_LEVEL) {
      const [first, last] = boundaryRange(boundaries, start, end);
      const cuts: number[] = [];
      for (let k = first; k < last; k++) if (level === SENTENCE_LEVEL || boundaries[k].paragraph) cuts.push(boundaries[k].at);
      return cuts;
    }
    const cuts: number[] = [];
    const sub = SUB_LEVELS[level - SENTENCE_LEVEL - 1];
    if (sub === "inner") {
      for (const e of sentenceEnds(text, start, end)) {
        const p = skipSpace(text, e, end);
        if (p > start && p < end) cuts.push(p);
      }
      return cuts;
    }
    for (const match of text.slice(start, end).matchAll(sub)) {
      const p = start + (match.index as number) + match[0].length;
      if (p > start && p < end) cuts.push(p);
    }
    return cuts;
  };

  const split = (start: number, end: number, level: number, tokens: number) => {
    if (tokens <= budget && (!units || level > SENTENCE_LEVEL)) {
      add(start, end, tokens);
      return;
    }
    // 문장 단위 하나가 홀로 한도를 넘는다: 여기서부터는 문장 가운데를 자른다.
    if (level === SENTENCE_LEVEL + 1 && tokens > budget) splitSentences++;
    if (level > LAST_LEVEL) {
      windows(start, end);
      return;
    }
    const cuts = cutsAt(start, end, level);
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
  return { pieces, splitSentences };
}
