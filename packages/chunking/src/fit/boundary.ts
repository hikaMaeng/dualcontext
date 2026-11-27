// 문자 경계: 청크를 어디서 끊어도 되는지. UTF-16 위치를 다루므로 서로게이트 쌍 가운데는 절대 끊지 않고(hard),
// 결합 문자 · ZWJ 이음 · 이모지 피부색 · 한글 첫가끝(조합형 자모의 중성 · 종성) 앞에서도 되도록 끊지 않는다(soft).
// soft 경계를 찾다가 SOFT_WINDOW 안에 없으면(끝없이 이어지는 결합 문자) hard 경계로 물러선다: 진행을 보장한다.

/** soft 경계를 찾아 거슬러 가는 최대 길이(UTF-16 단위). */
const SOFT_WINDOW = 32;

/** 이 글자 앞에서는 끊지 않는다: 결합 표시(Mn · Mc · Me, 이체 선택자 포함), ZWJ, 한글 중성 · 종성 자모, 확장 자모. */
const JOINS_BACKWARD = /^[\p{M}\u200D\u1160-\u11FF\uD7B0-\uD7FF]/u;

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** 서로게이트 쌍 가운데가 아니면 true. */
function isHardBoundary(text: string, i: number): boolean {
  if (i <= 0 || i >= text.length) return true;
  return !(isLow(text.charCodeAt(i)) && isHigh(text.charCodeAt(i - 1)));
}

/** 끊어도 되는 위치인지(soft 기준). 0 과 text.length 는 언제나 경계다. */
export function isBoundary(text: string, i: number): boolean {
  if (i <= 0 || i >= text.length) return true;
  if (!isHardBoundary(text, i)) return false;
  if (text.charCodeAt(i - 1) === 0x200d) return false;
  const code = text.codePointAt(i) as number;
  // 이모지 피부색(U+1F3FB–1F3FF)은 앞 글자에 붙는다.
  if (code >= 0x1f3fb && code <= 0x1f3ff) return false;
  return !JOINS_BACKWARD.test(text.slice(i, i + 2));
}

/**
 * `floor < b ≤ i` 인 가장 큰 soft 경계. 그 구간에 없으면 floor.
 * 다만 i 에서 SOFT_WINDOW 만큼 거슬러도 soft 경계가 없으면(결합 문자가 끝없이 이어짐) 가장 큰 hard 경계로 물러선다.
 */
export function snapDown(text: string, i: number, floor: number): number {
  if (i <= floor) return floor;
  const stop = Math.max(floor, i - SOFT_WINDOW);
  for (let b = i; b > stop; b--) if (isBoundary(text, b)) return b;
  if (stop === floor) return floor;
  for (let b = i; b > floor; b--) if (isHardBoundary(text, b)) return b;
  return floor;
}

/** `i ≤ b < ceil` 인 가장 작은 soft 경계. 없으면 ceil(ceil 은 경계로 본다). SOFT_WINDOW 안에 soft 경계가 없으면 hard 경계. */
export function snapUp(text: string, i: number, ceil: number): number {
  if (i >= ceil) return ceil;
  const stop = Math.min(ceil, i + SOFT_WINDOW);
  for (let b = i; b < stop; b++) if (isBoundary(text, b)) return b;
  if (stop === ceil) return ceil;
  for (let b = i; b < ceil; b++) if (isHardBoundary(text, b)) return b;
  return ceil;
}

/** from 다음 코드 포인트의 끝(서로게이트 쌍이면 2칸). 결합 문자를 무시하는 마지막 수단: 한 글자 묶음이 한도보다 커도 진행한다. */
export function nextCodePoint(text: string, from: number): number {
  if (from >= text.length) return text.length;
  return isHigh(text.charCodeAt(from)) && isLow(text.charCodeAt(from + 1)) ? from + 2 : from + 1;
}

/** from 보다 큰 가장 작은 경계(end 를 넘지 않음). 결합 문자가 SOFT_WINDOW 넘게 이어지면 코드 포인트 하나. */
export function nextBoundary(text: string, from: number, end: number): number {
  return from >= end ? end : snapUp(text, from + 1, end);
}
