import assert from "node:assert/strict";
import test from "node:test";
import { defaultResearcherStage, defaultRouterConfig, routerConfigSchema } from "./index.js";
import { stageSchema } from "./schema.js";

test("기본 설정은 검증 스키마를 통과하고 단계가 있다", () => {
  const config = defaultRouterConfig();
  assert.deepEqual(routerConfigSchema.parse(config), config);
  assert.equal(config.procedure.steps[0].type, "embedding");
  assert.deepEqual(stageSchema.parse(defaultResearcherStage()), defaultResearcherStage());
});

test("스키마는 단계 없는 단계(stage), 알 수 없는 종류, 범위 밖 값을 거부한다", () => {
  const base = defaultRouterConfig();
  assert.equal(routerConfigSchema.safeParse({ ...base, procedure: { steps: [] } }).success, false);
  assert.equal(stageSchema.safeParse({ steps: [{ type: "magic", topK: 1, parts: true, onError: "skip" }] }).success, false);
  assert.equal(routerConfigSchema.safeParse({ ...base, procedure: { steps: [{ type: "embedding", topK: 3, minScore: 1.5, margin: 0.05, parts: true, onError: "skip" }] } }).success, false);
  assert.equal(routerConfigSchema.safeParse({ ...base, split: { ...base.split, method: "other" } }).success, false);
  assert.equal(routerConfigSchema.safeParse({ ...base, procedure: { steps: [{ type: "llm", topK: 3, prompt: "", showScores: true, allowNone: true, parts: false, onError: "skip" }] } }).success, false);
});
