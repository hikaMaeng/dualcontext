// 임베딩 단계의 판정 풀이(순수). 통과 여부는 실제 라우팅과 같은 selectByEmbedding 으로 정하고, 떨어진 후보만 이유를 붙인다.
import type { EmbeddingDropReason, RouterStep, StageConfig, StepTrace } from "dualcontext_domain/common";
import { selectByEmbedding, type ScoredId } from "dualcontext_domain/server";

export type EmbeddingRule = Pick<Extract<RouterStep, { type: "embedding" }>, "topK" | "minScore" | "margin">;
export type EmbeddingVerdict = { score: number; rank: number; passed: boolean; reason: Exclude<EmbeddingDropReason, "not-candidate" | "individual-router"> | null };

/**
 * 점수표(임베딩 단계 입력 후보 전부)에 순위 · 통과 · 탈락 이유를 붙인다. 이유는 selectByEmbedding 의 거르는 순서를 따른다:
 * minScore 미만 → below-min-score, 최고 점수에서 margin 넘게 뒤처짐 → margin, 둘 다 통과했지만 위에서 topK 밖 → top-k.
 */
export function embeddingVerdicts(scores: ScoredId[], rule: EmbeddingRule): Map<number, EmbeddingVerdict> {
  // 점수표는 이미 순위순이지만(runEmbeddingStep), 다른 경로에서 왔을 때를 위해 다시 줄 세운다(안정 정렬이라 같은 점수의 순서는 유지된다).
  const ranked = [...scores].sort((a, b) => b.score - a.score).map((entry) => ({ item: entry.id, score: entry.score }));
  const passed = new Set(selectByEmbedding(ranked, rule).map((entry) => entry.item));
  const best = ranked[0]?.score ?? 0;
  const verdicts = new Map<number, EmbeddingVerdict>();
  ranked.forEach((entry, index) => {
    const reason = passed.has(entry.item) ? null : entry.score < rule.minScore ? "below-min-score" : entry.score < best - rule.margin ? "margin" : "top-k";
    verdicts.set(entry.item, { score: entry.score, rank: index + 1, passed: passed.has(entry.item), reason });
  });
  return verdicts;
}

/**
 * 갈래 단계 중 점검의 「임베딩 단계」: 첫 LLM 단계 앞까지(임베딩 · 키워드). 비싼 LLM 을 부르지 않고 바로 다시 계산할 수 있는 부분이다.
 * 첫 단계가 LLM 이면 빈 단계다(임베딩 판정 없음).
 */
export function embeddingStage(stage: StageConfig): StageConfig {
  const firstLlm = stage.steps.findIndex((step) => step.type === "llm");
  return { steps: firstLlm < 0 ? stage.steps : stage.steps.slice(0, firstLlm) };
}

/**
 * 점수표를 만든 임베딩 단계의 규칙. 파이프라인의 점수표는 **실패하지 않은 첫 임베딩 단계**의 것이므로 단계 기록(traces)과 맞춰 고른다.
 * 해당 단계가 없으면 null.
 */
export function scoringRule(stage: StageConfig, traces: StepTrace[]): EmbeddingRule | null {
  for (const [index, step] of stage.steps.entries()) {
    const trace = traces[index];
    if (!trace) return null;
    if (step.type === "embedding" && !trace.note?.startsWith("failed")) return step;
  }
  return null;
}
