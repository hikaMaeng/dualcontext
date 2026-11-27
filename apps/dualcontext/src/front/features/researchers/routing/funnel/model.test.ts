/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoutingCheckRow } from "dualcontext_domain/common";
import { countUndecided, embeddingFigures, filterRows, formatRate, gapToTop, isUndecided, progressPercent, scopesHaveUndecided, subQuestions } from "./model";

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

test("판정 불가 행: 틀림으로 세지 않고 따로 거르며, 하위 질문은 funnel.parts 에서 읽는다", () => {
  const undecided = row({ correct: false, undecided: "llm-required" });
  const rows = [row({ correct: false }), undecided];
  assert.equal(isUndecided(undecided), true);
  assert.equal(countUndecided(rows), 1);
  assert.equal(filterRows(rows, "wrong").length, 1);
  assert.equal(filterRows(rows, "undecided").length, 1);
  const parts = [{ asked: "보증금", selected: true, embedding: { score: 0.71, rank: 1, passed: true, reason: null } }, { asked: "갱신", selected: false, embedding: null }];
  assert.deepEqual(subQuestions(row({ funnel: { candidates: 5, embedding, llm: null, collect: null, parts } })), parts);
  assert.deepEqual(subQuestions(row({})), []);
});

test("지표의 판정 불가 수가 하나라도 있으면 표에 줄을 둔다", () => {
  const m = (undecided?: number) => ({ queries: 1, positiveSelectRate: null, neighborFalseRate: null, unrelatedFalseRate: null, materialReachRate: null, stolen: [], generatedOnly: false, ...(undecided === undefined ? {} : { undecided }) });
  assert.equal(scopesHaveUndecided({ all: m(), tune: m(0), verify: m() }), false);
  assert.equal(scopesHaveUndecided({ all: m(2), tune: m(1), verify: m(1) }), true);
});
