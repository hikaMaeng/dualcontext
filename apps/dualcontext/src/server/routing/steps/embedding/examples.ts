import { cosine } from "dualcontext_domain/server";

/**
 * R4 예시 질의 순위: 후보 점수 = max(후보 글 벡터의 코사인, 예시 질의 벡터들의 코사인). 차원이 질의와 다른 벡터는 비교하지 않고,
 * 비교할 벡터가 하나도 없는 후보는 빠진다(rankByEmbedding 과 같은 규칙). 예시가 모두 비면 rankByEmbedding 과 같은 순위다.
 */
export function rankWithExamples<T>(queryVector: number[], items: { item: T; vector: number[]; examples: number[][] }[]): { item: T; score: number }[] {
  const ranked: { item: T; score: number }[] = [];
  for (const entry of items) {
    const comparable = [entry.vector, ...entry.examples].filter((vector) => vector.length === queryVector.length);
    if (comparable.length === 0) continue;
    ranked.push({ item: entry.item, score: Math.max(...comparable.map((vector) => cosine(queryVector, vector))) });
  }
  return ranked.sort((a, b) => b.score - a.score);
}
