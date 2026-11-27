// 문장 단위 경계: 청크의 시작과 끝이 놓여도 되는 위치(문장 · 목록 항목 · 제목 · 표 행 · 코드 블록 같은 구조 단위의 시작).
// 모델 호출 없이 규칙만으로 정한다. 원문은 바꾸지 않는다(위치만). 근거: docs/internals.md#문장-경계
//
// 만드는 법:
// 1. 줄을 읽어 빈 줄로 문단을 나눈다. 코드 펜스 · 표 행(structure 의 덩어리)은 그 자체로 한 단위이며 안쪽에는 경계가 없다.
// 2. 문단 안의 줄바꿈마다 구조 경계인지 접힌 줄인지 정한다(lines.ts). 접힌 줄은 이어서 한 논리 줄로 본다.
// 3. 논리 줄 안의 문장 끝을 찾는다(terminal.ts).
// 경계 위치는 다음 단위의 첫 글자(공백 아닌 글자)다. 문단 · 덩어리 경계는 paragraph 표시를 단다(빈 줄이 앞에 있을 때).
import type { Atom } from "../structure/index.js";
import { isStructuralBreak, referenceWidth } from "./lines.js";
import { sentenceEnds } from "./terminal.js";

export { displayWidth, isStructuralBreak, referenceWidth } from "./lines.js";
export { sentenceEnds } from "./terminal.js";

/** 경계 하나. at = 다음 단위의 첫 글자 위치, paragraph = 빈 줄 뒤(문단 경계). */
export type Boundary = { at: number; paragraph: boolean };

type Line = { start: number; end: number; next: number };

const isSpaceCode = (code: number) => code === 32 || (code >= 9 && code <= 13) || code === 0xa0 || code === 0x3000 || code === 0xfeff || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x1680;

/** p 부터 공백을 건너뛴 위치(limit 를 넘지 않음). */
export function skipSpace(text: string, p: number, limit: number): number {
  while (p < limit && isSpaceCode(text.charCodeAt(p))) p++;
  return p;
}

/**
 * [from, to) 의 문장 단위 경계(from 과 to 는 넣지 않는다, 오름차순, 중복 없음). atoms 는 findAtoms(text, from, to) 의 결과.
 * 비용: 글 길이에 선형(줄마다 한 번, 문장 끝 정규식 한 번).
 */
export function sentenceBoundaries(text: string, from: number, to: number, atoms: Atom[]): Boundary[] {
  const out: Boundary[] = [];
  const begin = skipSpace(text, from, to);
  const push = (p: number, paragraph: boolean) => {
    const at = skipSpace(text, p, to);
    if (at <= begin || at >= to) return;
    const last = out[out.length - 1];
    if (last && last.at >= at) {
      if (last.at === at) last.paragraph ||= paragraph;
      return;
    }
    out.push({ at, paragraph });
  };

  // 문단(빈 줄 사이의 줄 묶음)을 하나씩 처리한다.
  let block: Line[] = [];
  let blankBefore = false;
  const flush = () => {
    if (block.length === 0) return;
    push(block[0].start, blankBefore);
    const lines = block.map((line) => text.slice(line.start, line.end));
    const width = referenceWidth(lines);
    // 논리 줄: 접힌 줄바꿈으로 이은 줄들.
    let logicalStart = block[0].start;
    for (let i = 0; i < block.length; i++) {
      const last = i === block.length - 1;
      const structural = !last && isStructuralBreak(lines[i], lines[i + 1], width);
      if (last || structural) {
        const logicalEnd = block[i].end;
        for (const end of sentenceEnds(text, logicalStart, logicalEnd)) push(end, false);
        if (structural) push(block[i + 1].start, false);
        if (!last) logicalStart = block[i + 1].start;
      }
    }
    block = [];
    blankBefore = false;
  };

  let atomIndex = 0;
  for (let lineStart = from; lineStart < to; ) {
    // 덩어리(펜스 · 표 행): 그 자체로 한 단위.
    while (atomIndex < atoms.length && atoms[atomIndex].end <= lineStart) atomIndex++;
    const atom = atoms[atomIndex];
    if (atom && atom.start <= lineStart && lineStart < atom.end) {
      flush();
      push(atom.start, blankBefore);
      push(atom.end, false);
      blankBefore = false;
      lineStart = atom.end;
      continue;
    }
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline < 0 || newline >= to ? to : newline;
    const next = newline < 0 || newline >= to ? to : newline + 1;
    if (text.slice(lineStart, lineEnd).trim() === "") {
      flush();
      blankBefore = true;
    } else {
      block.push({ start: lineStart, end: lineEnd, next });
    }
    lineStart = next;
  }
  flush();
  return out;
}

/** 경계 배열에서 lo < at < hi 인 것들의 [시작, 끝) 순번(이분 탐색). */
export function boundaryRange(boundaries: Boundary[], lo: number, hi: number): [number, number] {
  const first = lowerBound(boundaries, lo + 1);
  const last = lowerBound(boundaries, hi);
  return [first, Math.max(first, last)];
}

/** at >= p 인 첫 순번. */
export function lowerBound(boundaries: Boundary[], p: number): number {
  let lo = 0;
  let hi = boundaries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (boundaries[mid].at < p) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * 청크 경계 가운데 문장 단위 경계가 아닌 것의 수(청크 시작 · 끝을 각각 센다, 본문 [from, to) 의 처음 · 끝은 경계로 본다).
 * 청크 끝 e 는 공백을 건너뛴 다음 글자가 경계면 문장 단위 끝이다.
 */
export function countMidSentenceCuts(text: string, from: number, to: number, chunks: { start: number; end: number }[], boundaries: Boundary[]): number {
  const begin = skipSpace(text, from, to);
  const at = new Set(boundaries.map((boundary) => boundary.at));
  const ok = (p: number) => {
    const q = skipSpace(text, p, to);
    return q <= begin || q >= to || at.has(q);
  };
  let cuts = 0;
  for (const chunk of chunks) {
    if (!ok(chunk.start)) cuts++;
    if (!ok(chunk.end)) cuts++;
  }
  return cuts;
}
