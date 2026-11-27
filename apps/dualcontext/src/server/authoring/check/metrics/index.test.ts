import assert from "node:assert/strict";
import test from "node:test";
import type { RoutingCheckRow, RoutingQueryKind } from "dualcontext_domain/common";
import { checkMetrics, checkResult } from "./index.js";

const row = (text: string, kind: RoutingQueryKind, expect: "select" | "avoid", selected: boolean, extra: { purpose?: "tune" | "verify"; others?: string[]; materials?: number | null } = {}): RoutingCheckRow => ({
  query: { text, kind, purpose: extra.purpose ?? "tune", expect },
  group: "전역",
  router: "전역 라우터",
  funnel: { candidates: 3, embedding: null, llm: null, collect: extra.materials === undefined || extra.materials === null ? null : { materials: extra.materials, topScore: null } },
  selected,
  correct: expect === "select" ? selected : !selected,
  selectedOthers: extra.others ?? []
});

test("비율 분모: 선택돼야 하는 질의 · 이웃 · 그 밖의 avoid · 수집한 선택. 분모 0 이면 null", () => {
  const metrics = checkMetrics(
    [row("a", "positive", "select", true, { materials: 2 }), row("b", "manual", "select", false), row("c", "neighbor", "avoid", true, { materials: 0 }), row("d", "unrelated", "avoid", false), row("e", "log", "avoid", true)],
    null
  );
  assert.equal(metrics.queries, 5);
  assert.equal(metrics.positiveSelectRate, 0.5);
  assert.equal(metrics.neighborFalseRate, 1);
  assert.equal(metrics.unrelatedFalseRate, 0.5);
  assert.equal(metrics.materialReachRate, 0.5);
  assert.equal(metrics.generatedOnly, false);
  const empty = checkMetrics([], null);
  assert.deepEqual([empty.positiveSelectRate, empty.neighborFalseRate, empty.unrelatedFalseRate, empty.materialReachRate, empty.generatedOnly], [null, null, null, null, false]);
});

test("생성 질의 기준: 선택돼야 하는 질의가 모두 생성(positive)이면 generatedOnly", () => {
  assert.equal(checkMetrics([row("a", "positive", "select", true), row("b", "unrelated", "avoid", false)], null).generatedOnly, true);
  assert.equal(checkMetrics([row("a", "positive", "select", true), row("b", "imported", "select", true)], null).generatedOnly, false);
});

test("빼앗기 · 목적별 지표: 확인용 질의의 빼앗김은 verify 에만, 기준 지표는 따로", () => {
  const rows = [row("t", "positive", "select", true, { purpose: "tune", others: [] }), row("v", "imported", "avoid", true, { purpose: "verify", others: ["B"] })];
  const baseline = [row("t", "positive", "select", false, { purpose: "tune", others: ["A"] }), row("v", "imported", "avoid", false, { purpose: "verify", others: ["B", "C"] })];
  const result = checkResult(rows, baseline);
  assert.deepEqual(result.metrics.all.stolen, [{ query: "t", from: "A" }, { query: "v", from: "C" }]);
  assert.deepEqual(result.metrics.tune.stolen, [{ query: "t", from: "A" }]);
  assert.deepEqual(result.metrics.verify.stolen, [{ query: "v", from: "C" }]);
  assert.equal(result.metrics.verify.unrelatedFalseRate, 1);
  assert.equal(result.baseline?.verify.unrelatedFalseRate, 0, "확인용 질의가 초안 뒤에 나빠졌다(전 0 → 후 1)");
  assert.equal(checkResult(rows, null).baseline, null);
});
