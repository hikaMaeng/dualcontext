import type { RouterStep } from "dualcontext_domain/common";
import { rankByEmbedding, selectByEmbedding, settled } from "dualcontext_domain/server";
import type { StepEnv, StepResult } from "../types.js";
import { rankWithExamples } from "./examples.js";

/**
 * 임베딩 단계: 입력 후보를 질의와의 코사인으로 줄 세워 minScore, margin, topK 규칙으로 남긴다. 점수는 입력 후보 전부에 대해 돌려준다.
 * R4: text 가 "embedding-text" 면 후보 글을 routing.embeddingText 로(비면 기존 글), examples 가 켜지면 점수 = max(후보 글 벡터, 예시 질의 벡터들).
 * 두 옵션이 꺼져 있으면(생략) 기존과 같은 호출 · 같은 순위다.
 */
export async function runEmbeddingStep<T extends { id: number }>(step: Extract<RouterStep, { type: "embedding" }>, items: T[], env: StepEnv<T>): Promise<StepResult<T>> {
  // 호출들은 병렬이고, 하나가 실패해도 다른 것이 정착한 뒤에 던진다(고아 호출을 남기지 않는다).
  const queryPromise = env.embedQuery();
  const vectorsPromise = step.text === undefined ? env.vectorsOf(items) : env.vectorsOf(items, step.text);
  const examplesPromise = step.examples && env.examplesOf ? env.examplesOf(items) : Promise.resolve(null);
  await settled([queryPromise, vectorsPromise, examplesPromise]);
  const [queryVector, vectors, examples] = [await queryPromise, await vectorsPromise, await examplesPromise];
  const ranked =
    examples === null
      ? rankByEmbedding(queryVector, items.map((item, index) => ({ item, vector: vectors[index] })))
      : rankWithExamples(queryVector, items.map((item, index) => ({ item, vector: vectors[index], examples: examples[index] })));
  const picked = selectByEmbedding(ranked, step);
  return {
    items: picked.map((entry) => entry.item),
    scores: ranked.map((entry) => ({ id: entry.item.id, score: entry.score, selected: picked.some((chosen) => chosen.item === entry.item) }))
  };
}
