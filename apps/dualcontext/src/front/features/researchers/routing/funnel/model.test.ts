/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoutingCheckRow } from "dualcontext_domain/common";
import { embeddingFigures, filterRows, formatRate, gapToTop, progressPercent } from "./model";

const embedding = { score: 0.692, rank: 2, topScore: 0.7476, minScore: 0.5, margin: 0.05, topK: 3, passed: false, reason: "margin" as const, competitors: [] };
const row = (over: Partial<RoutingCheckRow>): RoutingCheckRow => ({
  query: { text: "q", kind: "manual", purpose: "tune", expect: "select" },
  group: "기본", router: "기본", funnel: { candidates: 5, embedding, llm: null, collect: null }, selected: false, correct: false, selectedOthers: [], ...over
});

test("행 거르기: 틀린 것 · LLM 판정이 갈린 것 · 목적별", () => {
  const rows = [
    row({ correct: true }),
    row({ funnel: { candidates: 5, embedding, llm: { runs: 3, selected: 1, split: true }, collect: null } }),
    row({ correct: true, query: { text: "v", kind: "manual", purpose: "verify", expect: "avoid" } })
  ];
  assert.equal(filterRows(rows, "all").length, 3);
  assert.equal(filterRows(rows, "wrong").length, 1);
  assert.equal(filterRows(rows, "split").length, 1);
  assert.equal(filterRows(rows, "verify")[0].query.text, "v");
});

test("마진 탈락 사례(0.692 vs 1위 0.7476)의 격차와 수치 글", () => {
  assert.equal(gapToTop(embedding), 0.0556);
  assert.equal(embeddingFigures(embedding), "0.692 #2 / 0.5 · 0.05 · 3");
  assert.equal(gapToTop({ ...embedding, score: null }), null);
});

test("비율과 진행률", () => {
  assert.equal(formatRate(null), "-");
  assert.equal(formatRate(11 / 12), "91.7%");
  assert.equal(progressPercent({ progress: { done: 1, total: 3 } }), 33);
  assert.equal(progressPercent({ progress: { done: 0, total: 0 } }), 0);
});
