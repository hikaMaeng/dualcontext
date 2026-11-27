// 쪼개지 않을 덩어리(atom): 코드 펜스(``` · ~~~ 블록 전체)와 표 행(`|` 로 시작하는 줄 하나).
// 분할(split)은 덩어리가 한도 안에 들면 그 안에서 자르지 않고, 겹침 시작(pack)은 덩어리 가운데에 두지 않는다.
// 마크다운 방식만이 아니라 재귀 방식에도 쓴다(일반 글에 섞인 코드 · 표도 행 가운데서 끊지 않게).

export type Atom = { start: number; end: number; kind: "fence" | "row" };

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

/** `[from, to)` 의 덩어리들(시작 위치 순, 겹치지 않음). 닫히지 않은 펜스는 to 까지다. 덩어리 끝은 줄바꿈 다음 위치. */
export function findAtoms(text: string, from: number, to: number): Atom[] {
  const atoms: Atom[] = [];
  let fence: { start: number; marker: string } | null = null;
  for (let lineStart = from; lineStart < to; ) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline < 0 || newline >= to ? to : newline + 1;
    const line = text.slice(lineStart, lineEnd).replace(/\r?\n$/, "");
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === fence.marker[0] && close[1].length >= fence.marker.length) {
        atoms.push({ start: fence.start, end: lineEnd, kind: "fence" });
        fence = null;
      }
    } else {
      const open = FENCE_OPEN.exec(line);
      // 백틱 펜스의 정보 문자열에는 백틱이 올 수 없다(CommonMark).
      if (open && !(open[1][0] === "`" && line.slice(open[0].length).includes("`"))) fence = { start: lineStart, marker: open[1] };
      else if (/^\s*\|/.test(line)) atoms.push({ start: lineStart, end: lineEnd, kind: "row" });
    }
    lineStart = lineEnd;
  }
  if (fence) atoms.push({ start: fence.start, end: to, kind: "fence" });
  return atoms;
}

/** p 를 가운데(start < p < end)에 품은 덩어리의 순번. 없으면 -1. 이분 탐색. */
export function atomIndexAt(atoms: Atom[], p: number): number {
  let lo = 0;
  let hi = atoms.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const atom = atoms[mid];
    if (p <= atom.start) hi = mid - 1;
    else if (p >= atom.end) lo = mid + 1;
    else return mid;
  }
  return -1;
}
