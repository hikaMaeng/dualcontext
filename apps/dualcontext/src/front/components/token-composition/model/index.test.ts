/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { compositionOf, emptyTally, type UsageEntry } from "dualcontext_domain/common";
import { compareRows, matrixOf, percent, perRun } from "./index";

const entry = (node: string, stage: UsageEntry["stage"], input: number): UsageEntry => ({ ...emptyTally(), calls: 1, node, stage, kind: "chat", server: "s", model: "m", input });
const of = (...entries: UsageEntry[]) => compositionOf([{ usage: { tokenizer: "t", entries, requests: [], droppedRequests: 0, materials: [], contexts: {}, context: null } }]);

test("percent: 소수 한 자리, 아주 작은 값은 <0.1%", () => {
  assert.deepEqual([percent(0), percent(0.5379), percent(0.0004), percent(1)], ["0.0%", "53.8%", "<0.1%", "100.0%"]);
});

test("perRun: 실행이 없으면 0", () => {
  assert.equal(perRun(100, 3), 33);
  assert.equal(perRun(100, 0), 0);
});

test("compareRows: 실행당 토큰과 비중, 차이 = b - a, 한쪽에 없는 줄은 0", () => {
  const a = of(entry("item", "fit", 100), entry("item", "collect", 300));
  const b = of(entry("item", "collect", 400), entry("item", "analyze", 400));
  assert.deepEqual(compareRows(a.stages, 1, b.stages, 2), [
    { key: "collect", a: { tokens: 300, share: 0.75 }, b: { tokens: 200, share: 0.5 }, delta: -100 },
    { key: "analyze", a: { tokens: 0, share: 0 }, b: { tokens: 200, share: 0.5 }, delta: 200 },
    { key: "fit", a: { tokens: 100, share: 0.25 }, b: { tokens: 0, share: 0 }, delta: -100 }
  ]);
});

test("matrixOf: 노드 × 공정 칸의 비중", () => {
  const matrix = matrixOf(of(entry("n1", "collect", 60), entry("n1", "fit", 20), entry("n2", "fit", 20)));
  assert.deepEqual(matrix.stages, ["collect", "fit"]);
  assert.deepEqual(matrix.rows, [
    { node: "n1", share: 0.8, cells: { collect: 0.6, fit: 0.2 } },
    { node: "n2", share: 0.2, cells: { fit: 0.2 } }
  ]);
});
