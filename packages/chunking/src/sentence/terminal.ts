// 문장 끝 찾기(한 줄 또는 접힌 줄을 이은 논리 줄 안). 원문은 바꾸지 않고 위치만 돌려준다.
// 근거와 예외 목록: docs/internals.md#문장-경계
//
// 후보: 라틴 마침표류(. ! ? …, 연속 허용) 또는 CJK 마침표(。！？．), 뒤에 닫는 따옴표 · 괄호가 붙을 수 있다.
// - CJK 마침표는 뒤 공백이 없어도 문장 끝이다(중국어 · 일본어는 띄어 쓰지 않는다).
// - 라틴 마침표류는 뒤가 공백 · 글 끝이어야 한다(3.14 · v1.2 · example.com · a.b 는 후보가 아니다).
//   다만 한글 + 마침표 + 한글(「끝났다.다음」)은 띄어쓰기를 빠뜨린 문장 끝으로 본다.
// 후보를 거르는 규칙(라틴만):
// - 다음 글자(공백 건너뜀)가 라틴 소문자 · 쉼표 · 세미콜론 · 콜론 · 닫는 괄호면 문장 끝이 아니다(약어 「approx. five」, 「Wait... what」).
// - 마침표 하나(. 로 끝나는 후보)면 앞 낱말을 본다: 약어 목록(Dr. · e.g. · Fig. · No. …), 대문자 한 글자(이니셜 「J. Smith」),
//   줄 맨 앞의 번호 · 기호 목록 표지(「1.」 「1.2.」 「a.」 「가.」 「IV.」)는 문장 끝이 아니다.

/** 마침표 하나로 끝나는 약어(소문자, 안쪽 점 유지). 문장 끝에 자주 오는 etc. 는 넣지 않는다(다음 글자가 소문자면 앞 규칙이 거른다). */
const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "mt", "ft", "vs", "cf", "al", "approx", "dept", "est", "inc", "ltd", "co", "corp",
  "fig", "figs", "eq", "eqs", "no", "nos", "vol", "vols", "pp", "p", "ch", "sec", "art", "ed", "eds", "rev", "gen", "gov", "lt", "col", "sgt", "capt",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
  "e.g", "i.e", "u.s", "u.k", "a.m", "p.m", "ph.d", "et al", "viz", "ca"
]);

const TERMINAL = /(?:[.!?]+|…+)["'”’)\]」』»]*|[。！？．]+["'”’)\]」』]*/g;
const CJK_STOP = /^[。！？．]/;
const HANGUL = /[가-힣]/;
const SPACE = /\s/;

/**
 * 마침표 하나 앞의 낱말이 약어 · 이니셜 · 목록 표지라서 문장 끝이 아닌지. dot = 마침표 위치, floor = 논리 줄의 시작.
 * 목록 표지는 논리 줄 맨 앞에서만 본다: 논리 줄 안의 줄바꿈은 접힌 줄이므로, 「…경계」 다음 줄이 「다. 다음」이면 그 「다.」는 문장 끝이다.
 */
function isNonTerminalDot(text: string, dot: number, floor: number): boolean {
  let s = dot;
  // 낱말: 라틴 · 숫자 · 한글 · 안쪽 점(e.g · u.s · 1.2)
  while (s > floor && /[A-Za-z0-9.가-힣]/.test(text[s - 1])) s--;
  let word = text.slice(s, dot);
  // 「et al.」 처럼 두 낱말 약어
  if (word.toLowerCase() === "al" && /et\s$/i.test(text.slice(Math.max(floor, s - 3), s))) word = "et al";
  if (word === "") return false;
  // 하이픈으로 접힌 낱말의 뒷조각(「resu-」 다음 줄 「lt.」)은 약어 · 표지가 아니다.
  if (/-\r?\n$/.test(text.slice(Math.max(floor, s - 3), s))) return false;
  const lower = word.toLowerCase();
  if (ABBREVIATIONS.has(lower)) return true;
  // 이니셜: 대문자 한 글자(앞이 낱말 글자가 아님)
  if (/^[A-Z]$/.test(word)) return true;
  // 논리 줄 맨 앞(들여쓰기 · 괄호만 앞에 옴)의 목록 표지
  const before = text.slice(floor, s);
  if (/^[\s(]*$/.test(before) && /^(?:\d{1,3}(?:\.\d{1,3})*|[A-Za-z]|[IVXLivxl]{1,5}|[가-힣])$/.test(word)) return true;
  return false;
}

/**
 * [start, end) 안의 문장 끝 위치들(마침표류와 닫는 따옴표 · 괄호 바로 뒤, 공백 앞). 오름차순.
 * end 에 닿는 끝은 돌려주지 않는다(구간 끝은 호출자가 이미 경계로 다룬다).
 */
export function sentenceEnds(text: string, start: number, end: number): number[] {
  const ends: number[] = [];
  const slice = text.slice(start, end);
  for (const match of slice.matchAll(TERMINAL)) {
    const m = start + (match.index as number);
    const e = m + match[0].length;
    if (e >= end) continue;
    if (CJK_STOP.test(match[0])) {
      ends.push(e);
      continue;
    }
    const next = text[e];
    if (!SPACE.test(next)) {
      // 한글.한글(띄어쓰기 누락)만 받아들인다.
      if (!(HANGUL.test(next) && m > 0 && HANGUL.test(text[m - 1]) && match[0][0] === ".")) continue;
    } else {
      // 공백 뒤 첫 글자
      let q = e;
      while (q < end && SPACE.test(text[q])) q++;
      if (q >= end) continue;
      if (/[a-z,;:)\]}]/.test(text[q])) continue;
    }
    // 마침표 하나(…? ! 섞이지 않음)면 앞 낱말 검사
    const marks = match[0].replace(/["'”’)\]」』»]+$/, "");
    if (marks === "." && isNonTerminalDot(text, m, start)) continue;
    ends.push(e);
  }
  return ends;
}
