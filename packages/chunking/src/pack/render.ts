// 원문 구간 → 저장할 청크 글. 모든 크기 판단(분할 · 묶기 · 합치기)은 이 글의 토큰 수로 한다: 잰 것이 곧 저장하는 것이다.

/** 원문 구간 [start, end) 를 청크로 만든 결과. start · end 는 정리(공백 제거) 뒤의 원문 위치, text 는 접두를 포함한 최종 글. */
export type Rendered = { start: number; end: number; text: string };
export type Render = (start: number, end: number) => Rendered;
/** 구간 하나를 청크로 만든 것과 그 토큰 수. */
export type Span = Rendered & { tokens: number };

const isSpace = (code: number) => code === 32 || (code >= 9 && code <= 13) || code === 0xa0 || code === 0xfeff || code === 0x1680 || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000;

/** 앞뒤 공백을 뺀 구간(String.prototype.trim 과 같은 공백 집합). 공백뿐이면 start === end. */
export function trimRange(text: string, start: number, end: number): [number, number] {
  while (start < end && isSpace(text.charCodeAt(start))) start++;
  while (end > start && isSpace(text.charCodeAt(end - 1))) end--;
  return [start, end];
}

/** 공백을 정리하고 decorate(정리된 시작 위치)가 준 접두를 붙인다. 공백뿐인 구간은 빈 글(접두 없음). */
export function trimmedRender(text: string, decorate: (start: number) => string): Render {
  return (start, end) => {
    const [s, e] = trimRange(text, start, end);
    return { start: s, end: e, text: s === e ? "" : decorate(s) + text.slice(s, e) };
  };
}

/** 원문 그대로(토큰 고정 창). */
export function exactRender(text: string): Render {
  return (start, end) => ({ start, end, text: text.slice(start, end) });
}
