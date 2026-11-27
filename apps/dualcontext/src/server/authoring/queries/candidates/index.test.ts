import assert from "node:assert/strict";
import test from "node:test";
import type { AugmentPair, RoutingTrace } from "dualcontext_domain/common";
import { candidateOf, nearThresholdGap } from "./index.js";

const trace = (scores: [string, number, boolean][]): RoutingTrace => ({ researchers: scores.map(([name, score, selected]) => ({ name, score, selected })), procedures: [] });
const pair = (researcher: string, materialCount: number): AugmentPair => ({ researcher, procedure: null, materialCount, materials: [], procedureRouting: "none" });
const observed = (routing: RoutingTrace | null, pairs: AugmentPair[], planItem = false) => ({ runId: 9, createdAt: "2026-11-27T00:00:00.000Z", query: "q", routing, pairs, planItem });
const lane = new Set(["법률", "기상"]);
const rule = { minScore: 0.7, margin: 0.05 };

test("조사원 0개 → no-researcher, 대상 선택 · 자료 0 → no-material", () => {
  assert.equal(candidateOf(observed(trace([["법률", 0.5, false]]), []), "법률", lane, rule)?.reason, "no-researcher");
  const zero = candidateOf(observed(trace([["법률", 0.75, true]]), [pair("법률", 0), pair("법률", 0)], true), "법률", lane, rule);
  assert.equal(zero?.reason, "no-material");
  assert.equal(zero?.planItem, true);
  assert.equal(candidateOf(observed(trace([["법률", 0.75, true]]), [pair("법률", 3)]), "법률", lane, rule), null, "자료가 있으면 후보 아님");
});

test("기준값 근처: 통과 기준 max(minScore, 갈래 1위 - margin)보다 gap 이하로 모자라 탈락", () => {
  // 1위 0.80 → 기준 0.75. 0.72 는 0.03 모자람(근처), 0.65 는 0.10 모자람(멀다).
  const near = candidateOf(observed(trace([["기상", 0.8, true], ["법률", 0.72, false]]), [pair("기상", 2)]), "법률", lane, rule);
  assert.deepEqual([near?.reason, near?.score, near?.threshold], ["near-threshold", 0.72, 0.75]);
  assert.equal(candidateOf(observed(trace([["기상", 0.8, true], ["법률", 0.65, false]]), [pair("기상", 2)]), "법률", lane, rule), null);
  // 다른 갈래(그룹)의 높은 점수는 1위로 치지 않는다: 기준 = minScore 0.7, 0.68 은 근처.
  assert.equal(candidateOf(observed(trace([["코드", 0.95, true], ["법률", 0.68, false]]), [pair("코드", 1)]), "법률", lane, rule)?.threshold, 0.7);
  assert.equal(candidateOf(observed(trace([["기상", 0.8, true], ["법률", 0.72, false]]), [pair("기상", 2)]), "법률", lane, null), null, "임베딩 단계가 없으면 근처 판정 없음");
  assert.ok(nearThresholdGap > 0.03 && nearThresholdGap < 0.1);
});
