// 이웃 대조의 순수 계산: 코사인 유사도, 설명 · 키워드 용어 집합의 겹침과 차이(모델 호출 없음).
// 「주제」는 설명의 용어와 키워드(구 단위)로 근사한다. 같은 뜻의 다른 표현은 겹침으로 잡히지 않는다(유사도 점수가 그 몫을 본다).
import type { NeighborComparison, Researcher } from "dualcontext_domain/common";
import { termsOf } from "../terms.js";

export const maxShared = 10;
export const maxUnique = 15;

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    dot += (a[index] as number) * (b[index] as number);
    na += (a[index] as number) ** 2;
    nb += (b[index] as number) ** 2;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/** 조사원의 주제 용어: 키워드(구 그대로) + 설명의 용어. 키 = 소문자, 값 = 처음 본 표기. */
export function topicTerms(researcher: Pick<Researcher, "description" | "keywords">): Map<string, string> {
  const terms = new Map<string, string>();
  for (const keyword of researcher.keywords) {
    const form = keyword.trim();
    if (form !== "" && !terms.has(form.toLowerCase())) terms.set(form.toLowerCase(), form);
  }
  for (const { key, form } of termsOf(researcher.description)) if (!terms.has(key)) terms.set(key, form);
  return terms;
}

/** 이웃 목록(유사도 내림차순, limit 개)과 겹치는 · 이웃만의 · 초안만의 용어. */
export function compareTerms(draft: Researcher, draftVector: number[], others: { researcher: Researcher; vector: number[] }[], limit: number): NeighborComparison {
  const mine = topicTerms(draft);
  const ranked = others
    .map((other) => ({ ...other, similarity: cosine(draftVector, other.vector) }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
  const covered = new Set<string>();
  const neighbors = ranked.map(({ researcher, similarity }) => {
    const theirs = topicTerms(researcher);
    for (const key of theirs.keys()) covered.add(key);
    return {
      id: researcher.id,
      name: researcher.name,
      similarity: Number(similarity.toFixed(4)),
      shared: [...mine.entries()].filter(([key]) => theirs.has(key)).map(([, form]) => form).slice(0, maxShared),
      onlyNeighbor: [...theirs.entries()].filter(([key]) => !mine.has(key)).map(([, form]) => form).slice(0, maxShared)
    };
  });
  return { neighbors, unique: [...mine.entries()].filter(([key]) => !covered.has(key)).map(([, form]) => form).slice(0, maxUnique) };
}
