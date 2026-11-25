import { keysOf, queryTerms, touches } from "../keys/index.js";
import { joinUnits, shrinkUnits, splitUnits, type Unit } from "../units/index.js";

export const omissionMark = (count: number) => `…(${count}개 단락 생략)`;

/**
 * 원문의 부분집합으로 상한에 맞춘다(고쳐 쓰지 않는다). 단락 점수 = 질의에 닿으면 4, 출처 번호가 있으면 2, 수치 · 식별자가 있으면 1.
 * 점수 높은 것부터(같으면 앞의 것부터) 담고, 원래 순서로 잇는다. 담긴 단락의 머리글은 함께 담는다. 생략한 수를 끝에 적는다.
 * 상한 안에 하나도 못 담으면 빈 문자열이다.
 */
export function cutToFit(text: string, cap: number, query: string, count: (text: string) => number): string {
  if (count(text) <= cap) return text;
  const units = shrinkUnits(splitUnits(text), Math.max(1, Math.floor(cap / 4)), count);
  const terms = queryTerms(query);
  const score = (unit: Unit) => {
    const keys = [...keysOf(unit.text)];
    return (touches(unit.text, terms) ? 4 : 0) + (keys.some((key) => key.startsWith("[R")) ? 2 : 0) + (keys.length > 0 ? 1 : 0);
  };
  /** 단락마다 위에 놓인 머리글들의 번호. */
  const headings: number[][] = [];
  const open: number[] = [];
  units.forEach((unit, index) => {
    if (unit.level > 0) {
      while (open.length > 0 && units[open[open.length - 1]].level >= unit.level) open.pop();
      headings[index] = [...open];
      open.push(index);
    } else headings[index] = [...open];
  });
  const body = units.map((unit, index) => ({ unit, index })).filter((entry) => entry.unit.level === 0);
  const ranked = [...body].sort((a, b) => score(b.unit) - score(a.unit) || a.index - b.index);
  const sizes = units.map((unit) => count(unit.text) + 1);
  const room = cap - count(omissionMark(units.length)) - 1;
  const chosen = new Set<number>();
  let used = 0;
  for (const { index } of ranked) {
    const wanted = [...headings[index].filter((heading) => !chosen.has(heading)), index];
    const cost = wanted.reduce((sum, entry) => sum + sizes[entry], 0);
    if (used + cost > room) continue;
    for (const entry of wanted) chosen.add(entry);
    used += cost;
  }
  const render = () => {
    const omitted = body.filter((entry) => !chosen.has(entry.index)).length;
    if (chosen.size === 0) return "";
    return `${joinUnits(units.filter((_unit, index) => chosen.has(index)))}\n\n${omissionMark(omitted)}`;
  };
  // 이어 붙인 글의 토큰은 조각의 합과 조금 다를 수 있다. 넘으면 점수가 낮은 것부터 뺀다.
  let result = render();
  for (let index = ranked.length - 1; index >= 0 && result !== "" && count(result) > cap; index -= 1) {
    if (!chosen.delete(ranked[index].index)) continue;
    for (const heading of headings[ranked[index].index]) {
      if (![...chosen].some((entry) => units[entry].level === 0 && headings[entry].includes(heading))) chosen.delete(heading);
    }
    result = render();
  }
  return result;
}
