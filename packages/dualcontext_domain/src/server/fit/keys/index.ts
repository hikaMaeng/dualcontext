import { splitUnits } from "../units/index.js";

/**
 * 축약이 지켜야 하는 표기: 출처 번호, 수치, 식별자(코드 이름 · 경로 · 약어 · 버전). 글자 그대로 대조한다.
 * 의미의 보존을 보증하지는 않는다(이름이 남아도 문장의 조건이 빠질 수 있다).
 */
const sourcePattern = /\[R\d+-\d+\]/g;
// 두 자리 이상이거나 소수점 · 쉼표가 있거나 % 가 붙은 수. 목록 번호 같은 한 자리 수는 세지 않는다.
const numberPattern = /\d+(?:[.,]\d+)+%?|\d{2,}%?|\d%/g;
const wordPattern = /[A-Za-z_][A-Za-z0-9_]*(?:[./:-][A-Za-z0-9_]+)*/g;

/** 평범한 낱말이 아닌 것: 낙타 표기, 밑줄 · 점 · 빗금이 든 이름, 글자와 숫자의 섞임, 두 글자 이상 대문자 약어. */
const isIdentifier = (word: string) => word.length >= 2 && (/[a-z][A-Z]/.test(word) || /[_./:]/.test(word) || (/[A-Za-z]/.test(word) && /\d/.test(word)) || /^[A-Z]{2,}(?:-[A-Z0-9]+)*$/.test(word));

const bareNumber = (value: string) => value.replace(/,/g, "").replace(/%$/, "");

/** 라이터가 붙인 유사도 표기는 자료의 내용이 아니라 틀이다. */
const scoreNote = /\(질의와의 유사도 [\d.]+\)/g;
/**
 * 주소는 글의 내용이 아니다(경로의 숫자 · 퍼센트 인코딩의 16진 조각이 「수치 · 식별자」로 잡히면 지킬 표기가 부풀고 축약이 늘 실패한다: 실제 모델 실행 #352 에서 질의에 닿는 표기 78개 중 대부분이 주소 조각이었다).
 * 스킴이 있는 주소와 도메인/경로 꼴, 퍼센트 인코딩을 지운다.
 */
const addressPattern = /https?:\/\/\S+|[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|kr|co|go|or|ac|dev|app|html?|php|jsp|aspx?)(?:\/\S*)?|(?:%[0-9A-Fa-f]{2})+/g;
/** 생략 표지의 수(생략한 단락 · 글자 수)는 이 글자가 만든 것이지 자료나 축약이 낸 수가 아니다(덜어낸 글이 「새 수치」를 냈다고 잡히면 안 된다). */
const omissionNote = /…\((?:이하 \d+자|\d+개 단락) 생략\)/g;
const bare = (text: string) => text.replace(scoreNote, " ").replace(omissionNote, " ").replace(sourcePattern, " ").replace(addressPattern, " ");

export function numbersOf(text: string): string[] {
  return (bare(text).match(numberPattern) ?? []).map(bareNumber);
}

export function keysOf(text: string): Set<string> {
  const keys = new Set<string>(text.match(sourcePattern) ?? []);
  for (const value of numbersOf(text)) keys.add(value);
  for (const word of bare(text).match(wordPattern) ?? []) if (isIdentifier(word)) keys.add(word);
  return keys;
}

/** 질의의 낱말(두 글자 이상). 한국어 조사를 대강 견디도록 한글이 든 세 글자 이상은 끝 글자를 뗀 것도 본다(식별자는 그대로만). */
export function queryTerms(query: string): string[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? [];
  return [...new Set(words.flatMap((word) => (word.length >= 3 && /\p{Script=Hangul}/u.test(word) ? [word, word.slice(0, -1)] : [word])))];
}

export const touches = (text: string, terms: string[]) => {
  const lower = text.toLowerCase();
  return terms.some((term) => lower.includes(term));
};

/** 원문에서 지켜야 할 표기 전체(all)와 그중 질의에 닿는 단락 또는 질의에 있는 것(priority). */
export function sourceKeys(text: string, query: string): { all: Set<string>; priority: Set<string> } {
  const terms = queryTerms(query);
  const all = keysOf(text);
  const priority = new Set<string>();
  for (const unit of splitUnits(text)) if (touches(unit.text, terms)) for (const key of keysOf(unit.text)) priority.add(key);
  for (const key of keysOf(query)) if (all.has(key)) priority.add(key);
  return { all, priority };
}
