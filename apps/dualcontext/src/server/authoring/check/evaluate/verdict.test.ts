import assert from "node:assert/strict";
import test from "node:test";
import { selectByEmbedding } from "dualcontext_domain/server";
import { embeddingStage, embeddingVerdicts, scoringRule } from "./verdict.js";

/** 결정적 의사 난수(시드 고정): 실패를 재현할 수 있게 한다. */
function random(seed: number) {
  let state = seed;
  return () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
}

test("통과 집합은 실제 selectByEmbedding 과 같고, 탈락 이유는 거르는 순서(minScore → margin → topK)를 따른다 — 무작위 2000건", () => {
  const next = random(7);
  for (let round = 0; round < 2000; round += 1) {
    const count = 1 + Math.floor(next() * 12);
    // 같은 점수(동점)도 섞는다.
    const scores = Array.from({ length: count }, (_value, index) => ({ id: index + 1, score: Math.round(next() * 20) / 20, selected: false })).sort((a, b) => b.score - a.score);
    const rule = { topK: 1 + Math.floor(next() * 5), minScore: Math.round(next() * 10) / 10, margin: Math.round(next() * 10) / 20 };
    const verdicts = embeddingVerdicts(scores, rule);
    const expected = new Set(selectByEmbedding(scores.map((entry) => ({ item: entry.id, score: entry.score })), rule).map((entry) => entry.item));
    const best = scores[0].score;
    for (const entry of scores) {
      const verdict = verdicts.get(entry.id);
      assert.ok(verdict);
      assert.equal(verdict.passed, expected.has(entry.id), `round ${round} id ${entry.id}`);
      if (verdict.passed) assert.equal(verdict.reason, null);
      else if (entry.score < rule.minScore) assert.equal(verdict.reason, "below-min-score");
      else if (entry.score < best - rule.margin) assert.equal(verdict.reason, "margin");
      else assert.equal(verdict.reason, "top-k");
    }
  }
});

test("앞선 분석의 사례: 0.692 가 1위 0.7476 에 격차 0.0556 으로 밀리면 margin(마진 0.05)", () => {
  const verdicts = embeddingVerdicts([{ id: 1, score: 0.7476, selected: true }, { id: 2, score: 0.692, selected: false }], { topK: 3, minScore: 0.6, margin: 0.05 });
  assert.deepEqual(verdicts.get(2), { score: 0.692, rank: 2, passed: false, reason: "margin" });
});

test("임베딩 단계는 첫 LLM 단계 앞까지, 점수 규칙은 실패하지 않은 첫 임베딩 단계", () => {
  const embedding = { type: "embedding" as const, topK: 3, minScore: 0.5, margin: 0.1, parts: true, onError: "skip" as const };
  const llm = { type: "llm" as const, topK: 2, prompt: "p", showScores: false, allowNone: true, parts: false, onError: "skip" as const };
  const stage = { steps: [{ ...embedding, minScore: 0.4 }, embedding, llm, { ...embedding, minScore: 0.9 }] };
  assert.equal(embeddingStage(stage).steps.length, 2);
  assert.equal(embeddingStage({ steps: [llm, embedding] }).steps.length, 0);
  const traces = [{ type: "embedding" as const, input: 3, output: 3, ms: 1, note: "failed(x)->skip" }, { type: "embedding" as const, input: 3, output: 2, ms: 1 }];
  assert.equal(scoringRule(stage, traces)?.minScore, 0.5, "첫 단계가 실패했으면 두 번째 규칙");
  assert.equal(scoringRule(stage, traces.slice(0, 1)), null);
});
