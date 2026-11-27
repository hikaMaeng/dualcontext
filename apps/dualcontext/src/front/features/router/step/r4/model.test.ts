/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RouterStep } from "dualcontext_domain/common";
import { r4Active, withEmbeddingText, withExamples, withScope } from "./model";

const embedding: Extract<RouterStep, { type: "embedding" }> = { type: "embedding", topK: 3, minScore: 0.5, margin: 0.05, parts: true, onError: "skip" };
const llm: Extract<RouterStep, { type: "llm" }> = { type: "llm", topK: 2, prompt: "p", showScores: false, allowNone: true, parts: false, onError: "skip" };

test("기본값으로 돌리면 필드를 지워 옛 단계 모양과 같다(기본값 불변)", () => {
  const on = withExamples(withEmbeddingText(embedding, "embedding-text"), true);
  assert.deepEqual(on, { ...embedding, text: "embedding-text", examples: true });
  assert.equal(r4Active(on), true);
  assert.deepEqual(withExamples(withEmbeddingText(on, "combined"), false), embedding);
  assert.equal(r4Active(embedding), false);
});

test("LLM 범위 · 제외 옵션", () => {
  assert.deepEqual(withScope(llm, true), { ...llm, scope: true });
  assert.deepEqual(withScope(withScope(llm, true), false), llm);
  assert.equal(r4Active({ type: "keyword", topK: 1, parts: false, onError: "skip" }), false);
});
