/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { baseDraft, metrics } from "../store/fake";
import { applyProposal, compareMetrics, formatMetric, needsLlm, proposalPatch, verifyWorsened } from "./model";

test("제안 → 패치: note 만 있으면 null(라우터 설정 제안은 폼에 넣지 않는다)", () => {
  assert.equal(proposalPatch({ note: "그룹 분리 검토" }), null);
  assert.deepEqual(proposalPatch({ description: "d", note: "n" }), { description: "d" });
  assert.equal(applyProposal(baseDraft, { keywords: ["판례"] }).keywords[0], "판례");
  assert.equal(applyProposal(baseDraft, { keywords: ["판례"] }).description, baseDraft.description);
});

test("지표 방향: 양성 · 자료 도달은 오를수록, 오선택 · 빼앗김은 내릴수록 좋다", () => {
  const before = metrics({ queries: 4, positiveSelectRate: 0.5, neighborFalseRate: 0.25, unrelatedFalseRate: null, materialReachRate: 1, stolen: [] });
  const after = metrics({ queries: 4, positiveSelectRate: 0.75, neighborFalseRate: 0.5, unrelatedFalseRate: 0, materialReachRate: 1, stolen: [{ query: "q", from: "웹" }] });
  assert.deepEqual(compareMetrics(before, after).map((d) => [d.key, d.change]), [
    ["positiveSelectRate", "better"],
    ["neighborFalseRate", "worse"],
    ["unrelatedFalseRate", "n/a"],
    ["materialReachRate", "same"],
    ["stolen", "worse"]
  ]);
});

test("확인용에서 나빠진 지표만 경고한다(확인용 질의가 없으면 경고 없음)", () => {
  const good = metrics({ queries: 2, positiveSelectRate: 1 });
  const bad = metrics({ queries: 2, positiveSelectRate: 0.5 });
  assert.deepEqual(verifyWorsened({ all: good, tune: bad, verify: good }, { all: good, tune: good, verify: bad }), ["positiveSelectRate"]);
  assert.deepEqual(verifyWorsened({ all: good, tune: bad, verify: good }, { all: good, tune: bad, verify: good }), []);
  const empty = metrics({ queries: 0 });
  assert.deepEqual(verifyWorsened({ all: good, tune: good, verify: empty }, { all: good, tune: good, verify: empty }), []);
});

test("지표 글", () => {
  assert.equal(formatMetric("positiveSelectRate", 10 / 12), "83.3%");
  assert.equal(formatMetric("stolen", 2), "2");
  assert.equal(formatMetric("neighborFalseRate", null), "-");
});

test("LLM 단계 재측정 판정: LLM 거절 진단이거나 판정 불가 행이 있을 때", () => {
  const plain = { query: { text: "q", kind: "manual" as const, purpose: "tune" as const, expect: "select" as const }, group: "g", router: "r", funnel: { candidates: 1, embedding: null, llm: null, collect: null }, selected: false, correct: false, selectedOthers: [] };
  assert.equal(needsLlm("llm-rejected", [[]]), true);
  assert.equal(needsLlm("below-min-score", [[plain]]), false);
  assert.equal(needsLlm("below-min-score", [[plain], [{ ...plain, undecided: "llm-required" as const }]]), true);
});
