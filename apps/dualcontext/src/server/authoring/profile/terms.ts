// 표본 글의 기계적 통계(모델 호출 없음): 대표 용어 · 식별자, 언어 비율, 시점 범위.
import type { DataProfile } from "dualcontext_domain/common";

/** 용어로 세지 않는 흔한 말(한국어 · 영어). 대표 용어가 기능어로 채워지지 않게 하는 최소 목록이다. */
const stopwords = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "you", "your", "not", "but", "have", "has", "can", "will", "all", "any",
  "into", "its", "our", "out", "use", "using", "used", "how", "what", "when", "which", "who", "why", "also", "more", "most", "than", "then", "there",
  "their", "them", "they", "these", "those", "been", "being", "about", "each", "other", "some", "such", "only", "over", "may", "one", "two", "new",
  "http", "https", "www", "com",
  "그리고", "그러나", "하지만", "또는", "또한", "이것", "그것", "저것", "있다", "없다", "한다", "하는", "있는", "없는", "된다", "되는", "대한", "위한", "통해",
  "경우", "때문", "따라", "같은", "모든", "어떤", "이런", "그런", "등의", "및", "수", "것", "등", "더", "이", "그", "저"
]);
/** 한국어 낱말 끝의 조사. 3자 이상 낱말에서만 뗀다(「서울」의 「울」 같은 오인을 줄인다). */
const particle = /(에서|으로|에게|까지|부터|처럼|이라|은|는|이|가|을|를|의|에|로|와|과|도|만)$/u;
const token = /[\p{L}\p{N}_][\p{L}\p{N}_.\-]*[\p{L}\p{N}_]|[\p{L}\p{N}]{2,}/gu;

/** 글 → 용어 목록(정규화 키와 처음 본 표기). 숫자만 · 1자 · 흔한 말은 뺀다. */
export function termsOf(text: string): { key: string; form: string }[] {
  const found: { key: string; form: string }[] = [];
  for (const match of text.matchAll(token)) {
    let form = match[0];
    if (/^\p{Script=Hangul}+$/u.test(form) && form.length >= 3) form = form.replace(particle, "");
    const key = form.toLowerCase();
    if (key.length < 2 || /^[\d.\-_]+$/.test(key) || stopwords.has(key)) continue;
    found.push({ key, form });
  }
  return found;
}

/** 표본 전체의 용어 빈도 상위 max 개(빈도 같으면 처음 나온 순). 표기는 처음 본 것을 쓴다(식별자의 대소문자 보존). */
export function topTerms(texts: string[], max: number): DataProfile["terms"] {
  const counts = new Map<string, { term: string; count: number; order: number }>();
  for (const text of texts) {
    for (const { key, form } of termsOf(text)) {
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { term: form, count: 1, order: counts.size });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.order - b.order).slice(0, max).map(({ term, count }) => ({ term, count }));
}

/** 라틴 문자 글의 언어를 기능어 수로 가른다(없으면 en). */
const latinMarkers: [string, RegExp][] = [
  ["es", /\b(el|los|las|que|del|para|por|una|con|es)\b/giu],
  ["fr", /\b(le|les|des|est|une|pour|dans|du|qui|et)\b/giu],
  ["pt", /\b(não|uma|com|para|os|as|do|da|que|em)\b/giu],
  ["en", /\b(the|and|of|to|is|in|for|with|that|on)\b/giu]
];

/** 글 하나의 주 언어(문자 체계 다수결, 라틴이면 기능어). 글자가 없으면 null. */
export function languageOf(text: string): string | null {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  const scripts: [string, number][] = [
    ["ko", count(/\p{Script=Hangul}/gu)],
    ["ja", count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)],
    ["zh", count(/\p{Script=Han}/gu)],
    ["ar", count(/\p{Script=Arabic}/gu)],
    ["hi", count(/\p{Script=Devanagari}/gu)],
    ["latin", count(/\p{Script=Latin}/gu)]
  ];
  // 한자는 한국어 · 일본어 글에도 섞이므로, 한글 · 가나가 있으면 그쪽이 이긴다.
  const [best, top] = scripts.reduce((winner, entry) => (entry[1] > winner[1] ? entry : winner));
  if (top === 0) return null;
  const kana = scripts[1][1];
  const hangul = scripts[0][1];
  if (best === "zh" && hangul > 0) return "ko";
  if (best === "zh" && kana > 0) return "ja";
  if (best !== "latin") return best;
  const [code, hits] = latinMarkers.map(([language, pattern]) => [language, count(pattern)] as const).reduce((winner, entry) => (entry[1] > winner[1] ? entry : winner));
  return hits > 0 ? code : "en";
}

/** 표본별 언어의 비율(소수 셋째 자리). 언어를 알 수 없는 표본은 분모에서 뺀다. */
export function languageShares(texts: string[]): DataProfile["languages"] {
  const codes = texts.map(languageOf).filter((code): code is string => code !== null);
  if (codes.length === 0) return [];
  const counts = new Map<string, number>();
  for (const code of codes) counts.set(code, (counts.get(code) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([code, count]) => ({ code, share: Number((count / codes.length).toFixed(3)) }));
}

const pad = (value: string) => value.padStart(2, "0");
const datePattern = /\b((?:19|20)\d{2})[-./](0?[1-9]|1[0-2])(?:[-./](0?[1-9]|[12]\d|3[01]))?\b|((?:19|20)\d{2})년(?:\s*(1[0-2]|0?[1-9])월)?/gu;

/** 글 속 날짜 표기(YYYY-MM[-DD], YYYY.MM, 「YYYY년 M월」)의 최소 · 최대. 정밀도가 다르면 앞부분 비교로 정렬된다(2024 < 2024-03 < 2024-03-05). 없으면 null. */
export function periodOf(texts: string[]): DataProfile["period"] {
  const found: string[] = [];
  for (const text of texts) {
    for (const match of text.matchAll(datePattern)) {
      if (match[1]) found.push([match[1], pad(match[2] as string), ...(match[3] ? [pad(match[3])] : [])].join("-"));
      else if (match[4]) found.push(match[5] ? `${match[4]}-${pad(match[5])}` : match[4]);
    }
  }
  if (found.length === 0) return null;
  found.sort();
  return { from: found[0] as string, to: found[found.length - 1] as string };
}
