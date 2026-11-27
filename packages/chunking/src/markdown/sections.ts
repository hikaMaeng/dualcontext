// 마크다운 구조 읽기: 맨 앞 YAML front matter 의 끝, ATX 제목(`#` ~ `######`)으로 나눈 절과 제목 경로.
// 코드 펜스 안의 `#` 줄은 제목이 아니다. Setext 제목(밑줄 `===` · `---`)은 front matter · 가로줄과 헷갈려 제목으로 보지 않는다(본문으로 남는다).
import { atomIndexAt, type Atom } from "../structure/index.js";

export type Heading = { level: number; title: string };

/** 절 하나: [start, end) 는 제목 줄(있으면)부터 다음 제목 줄 앞까지. headingAt = 제목 줄의 `#` 위치(없으면 -1). path = 바깥 → 이 절의 제목. */
export type Section = { start: number; end: number; headingAt: number; path: Heading[] };

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*\r?$/;

/** front matter(`---` 줄로 시작해 `---` 또는 `...` 줄로 끝남)의 끝 위치. 없으면 0(BOM 은 남긴다). */
export function frontMatterEnd(text: string): number {
  const open = /^\uFEFF?---[ \t]*\r?\n/.exec(text);
  if (!open) return 0;
  const match = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(text.slice(open[0].length));
  return match ? open[0].length + (match.index as number) + match[0].length : 0;
}

/** [from, to) 를 제목으로 나눈 절들(빈틈없이 덮음). 첫 제목 앞 글은 경로 없는 절이다. */
export function readSections(text: string, from: number, to: number, atoms: Atom[]): Section[] {
  const sections: Section[] = [];
  const stack: Heading[] = [];
  let current: Section = { start: from, end: to, headingAt: -1, path: [] };
  for (let lineStart = from; lineStart < to; ) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline < 0 || newline >= to ? to : newline + 1;
    // 펜스 시작 줄이거나 펜스 안의 줄: lineStart + 1 이 펜스 가운데에 든다(펜스 줄은 3글자 이상).
    const atom = atomIndexAt(atoms, lineStart + 1);
    const inFence = atom >= 0 && atoms[atom].kind === "fence";
    const match = inFence ? null : HEADING.exec(text.slice(lineStart, lineEnd).replace(/\n$/, ""));
    if (match) {
      const heading = { level: match[1].length, title: (match[2] ?? "").trim() };
      while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) stack.pop();
      stack.push(heading);
      if (lineStart > current.start) sections.push({ ...current, end: lineStart });
      current = { start: lineStart, end: to, headingAt: text.indexOf("#", lineStart), path: [...stack] };
    }
    lineStart = lineEnd;
  }
  if (current.start < to) sections.push(current);
  return sections;
}
