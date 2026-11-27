// 줄바꿈 판별: 한 문단(빈 줄 사이) 안의 줄바꿈 하나가 구조 경계(목록 · 제목 · 표 · 대화 · 시 · 로그의 줄)인지,
// 고정폭 · PDF 추출 글의 접힌 줄(문장이 이어짐, 한국어는 낱말 가운데에서도 접힌다)인지 정한다. 근거: docs/internals.md#문장-경계
//
// 순서대로 처음 맞는 규칙이 정한다.
// 1. 다음 줄이 목록 · 제목 · 인용 · 표 · 번호 표지로 시작하면 경계. 다만 한 글자 표지(「a. 」 「가. 」)는 접힌 줄의 시작(「…경계」 다음 줄이 「다. 다음」)과
//    모양이 같으므로 앞 줄이 짧거나(7번 폭 기준) 마침표류로 끝날 때만 표지로 본다.
// 2. 앞 줄이 제목 · 표 행이면 경계.
// 3. 다음 줄이 로그 시각 · [꼬리표] · 화자(「이름: 」)로 시작하면 경계.
// 4. 두 줄 다 4칸 이상(또는 탭) 들여 썼으면 경계(들여쓴 코드).
// 5. 앞 줄이 라틴 낱말 + 하이픈으로 끝나고 다음 줄이 소문자로 시작하면 접힘(낱말을 하이픈으로 나눈 줄).
// 6. 앞 줄이 한국어 서술 종결(「했다」 「합니다」 「이다」 「해요」 …)로 끝나면 경계(마침표 없는 한국어 종결 줄).
// 7. 폭: 문단 기준 폭(마지막 줄을 뺀 줄들의 최대 표시 폭) W 가 30칸 미만이면 짧은 줄 글(시 · 목록 · 대화)이라 경계.
//    아니면 앞 줄 폭이 0.7W 미만이면 일부러 끝낸 줄이라 경계, 그 이상이면 접힌 줄.
// 표시 폭은 동아시아 전각 글자(한글 · 한자 · 가나 · 전각 기호)를 2칸, 그 밖을 1칸으로 센다.

const MARKER = /^\s*(?:[-*+•·▪●○◦‣–—]\s|\d{1,3}(?:\.\d{1,3})*[.)]\s|\(\s*(?:\d{1,3}|[A-Za-z]|[가-힣])\s*\)|[①-⑳⑴-⒇]|#{1,6}(?:\s|$)|>|\||```|~~~)/;
const LETTER_MARKER = /^\s*(?:[A-Za-z]|[가-힣])[.)]\s/;
const ENDS_WITH_STOP = /[.!?…。！？:：]["'”’)\]」』]*$/;
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const ROW = /^\s*\|/;
const LOG_OR_SPEAKER = /^\s*(?:\[?\d{4}[-./]\d{1,2}[-./]\d{1,2}|\[?\d{1,2}:\d{2}(?::\d{2})?\b|\[[^\]\n]{1,40}\]|[^\s:：]{1,20}[:：]\s)/;
const INDENTED = /^(?: {4}|\t)/;
const HYPHEN_FOLD = /[A-Za-z]-$/;
/** 한국어 서술 종결(마침표 없이 줄을 끝내는 글에서 문장 끝으로 볼 만한 어미). 낱말 가운데 접힘(「다른」 → 「다 / 른」)과 헷갈리지 않게 앞 글자까지 본다. */
const KOREAN_TERMINAL = /(?:[었았였겠했됐왔갔봤졌렸웠셨]다|[습입]니다|[이]다|[한된는운인진할]다|있다|없다|같다|[했겠]어요|[해돼봐줘세셔워]요|[이에]요|[였었]죠|[하이]죠|니까|[했겠]음)$/;
// 「함 · 음 · 됨 · 임」 같은 짧은 명사형 종결은 낱말 가운데 접힘(「음식」 「임시」 「함께」)과 너무 자주 겹쳐 여기 넣지 않는다: 짧은 줄이면 7번 폭 규칙이 경계로 본다.
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;

/** 줄의 표시 폭(전각 2칸). 앞뒤 공백은 뺀다. */
export function displayWidth(line: string): number {
  let width = 0;
  for (const char of line.trim()) width += WIDE.test(char) ? 2 : 1;
  return width;
}

/** 문단의 기준 폭: 마지막 줄을 뺀 줄들의 최대 표시 폭(줄이 하나면 그 줄). */
export function referenceWidth(lines: string[]): number {
  const body = lines.length > 1 ? lines.slice(0, -1) : lines;
  return body.reduce((most, line) => Math.max(most, displayWidth(line)), 0);
}

/** 기준 폭이 이보다 작으면 짧은 줄 글로 본다(모든 줄바꿈이 경계). */
export const NARROW_WIDTH = 30;
/** 앞 줄 폭이 기준 폭의 이 비율 미만이면 일부러 끝낸 줄. */
export const SHORT_RATIO = 0.7;

/** 앞 줄 → 다음 줄 사이 줄바꿈이 구조 경계인지(아니면 접힌 줄). width = referenceWidth(문단의 줄들). */
export function isStructuralBreak(previous: string, next: string, width: number): boolean {
  const prev = previous.replace(/\r$/, "");
  const trimmed = prev.trimEnd();
  if (MARKER.test(next)) return true;
  const short = width < NARROW_WIDTH || displayWidth(prev) < width * SHORT_RATIO;
  if (LETTER_MARKER.test(next) && (short || ENDS_WITH_STOP.test(trimmed))) return true;
  if (HEADING.test(prev) || ROW.test(prev)) return true;
  if (LOG_OR_SPEAKER.test(next)) return true;
  if (INDENTED.test(prev) && INDENTED.test(next)) return true;
  if (HYPHEN_FOLD.test(trimmed) && /^\s*[a-z]/.test(next)) return false;
  if (KOREAN_TERMINAL.test(trimmed)) return true;
  return short;
}
