// 의미 청킹의 단위와 임베딩 글: 문장 단위(sentence/ + split 의 units 모드)와, 앞뒤 문장을 붙인 창 글.
import { trimmedRender, type Render } from "../pack/index.js";
import { sentenceBoundaries, type Boundary } from "../sentence/index.js";
import { splitPieces, type Piece } from "../split/index.js";
import { findAtoms } from "../structure/index.js";
import type { TokenCounter } from "../types/index.js";

export type Units = { units: Piece[]; boundaries: Boundary[]; render: Render; splitSentences: number };

/** 문장 단위(한도를 넘는 문장은 조각). 공백뿐인 단위는 뺀다. 순수 · 결정적. */
export function semanticUnits(text: string, budget: number, counter: TokenCounter): Units {
  const render = trimmedRender(text, () => "");
  const boundaries = sentenceBoundaries(text, 0, text.length, findAtoms(text, 0, text.length));
  const { pieces, splitSentences } = splitPieces(text, 0, text.length, budget, render, counter, boundaries, true);
  return { units: pieces.filter((piece) => render(piece.start, piece.end).text !== ""), boundaries, render, splitSentences };
}

/**
 * 문장 i 의 임베딩 글: 앞뒤 window 문장을 붙인 원문 구간(공백 정리). budget 을 넘으면 창을 하나씩 줄이고, 결국 문장 하나만 쓴다.
 * budget 은 청크 예산(= 임베딩 입력 한도 - 문서 접두 이하로 호출자가 맞춘 값)이라 임베딩 입력 한도를 넘지 않는다.
 */
export function windowTexts(units: Piece[], window: number, budget: number, render: Render, counter: TokenCounter): string[] {
  const n = units.length;
  return units.map((_, i) => {
    for (let w = window; w > 0; w--) {
      const text = render(units[Math.max(0, i - w)].start, units[Math.min(n - 1, i + w)].end).text;
      if (counter.count(text) <= budget) return text;
    }
    return render(units[i].start, units[i].end).text;
  });
}
