import assert from "node:assert/strict";
import test from "node:test";
import { budgetLimits, minCap, planCaps } from "./index.js";

const item = (id: string, top: boolean, needs: string[] = []) => ({ id, top, needs });

test("budgetLimits: 150k 창은 노드 몫 50k = 출력 8k + 추론 8k + 틀 2k + 자료 32k, 나머지 100k 가 의존 글의 몫", () => {
  assert.deepEqual(budgetLimits(150_000), { window: 150_000, reserve: 50_000, root: 100_000, node: 8_000, materials: 32_000 });
});

test("budgetLimits: 창이 0 이하이거나 없으면 예산을 쓰지 않는다", () => {
  assert.equal(budgetLimits(0), null);
  assert.equal(budgetLimits(undefined), null);
});

test("budgetLimits: 작은 창에서도 몫이 음수가 되지 않고 합이 창을 넘지 않는다", () => {
  for (const window of [4_000, 8_000, 16_000, 32_000, 64_000]) {
    const limits = budgetLimits(window);
    assert.ok(limits && limits.materials > 0 && limits.node > 0, String(window));
    assert.ok(limits.reserve + limits.root === window);
  }
});

test("planCaps: 의존 3개인 노드의 의존 글은 (창 - 자기 몫)/3 이지만 절대 상한 8k 를 넘지 않는다", () => {
  const limits = budgetLimits(150_000)!;
  const caps = planCaps([item("a", true, ["b", "c", "d"]), item("b", false), item("c", false), item("d", false)], limits);
  assert.equal(caps.get("b")?.cap, 8_000);
  assert.equal(caps.get("a")?.share, 8_000);
});

test("planCaps: 작은 창에서는 의존 수로 나눈 몫이 상한이다(33k 가 아니라 창이 정한다)", () => {
  const limits = budgetLimits(24_000)!; // root 16,000, node 4,000
  const caps = planCaps([item("a", true, ["b", "c", "d", "e", "f"]), ...["b", "c", "d", "e", "f"].map((id) => item(id, false))], limits);
  assert.equal(caps.get("b")?.cap, 3_200);
  assert.equal(caps.get("a")?.cap, 4_000);
});

test("planCaps: 최상위 아이템이 많으면 조립 몫이 줄고, 보강 몫(pendingTops)도 미리 뺀다", () => {
  const limits = budgetLimits(150_000)!;
  const tops = Array.from({ length: 16 }, (_, index) => item(`t${index}`, true));
  assert.equal(planCaps(tops, limits).get("t0")?.cap, 6_250);
  assert.equal(planCaps(tops.slice(0, 4), limits, 12).get("t0")?.cap, 6_250);
});

test("planCaps: 여러 부모가 쓰는 노드는 가장 작은 몫을 따른다", () => {
  const limits = budgetLimits(24_000)!;
  const caps = planCaps([item("a", true, ["x"]), item("b", true, ["x", "y", "z", "w"]), item("x", false), item("y", false), item("z", false), item("w", false)], limits);
  assert.equal(caps.get("x")?.cap, 4_000);
  const wide = planCaps([item("a", true, ["x"]), item("b", true, ["x", "y", "z", "w", "v", "u", "s", "r"]), ...["x", "y", "z", "w", "v", "u", "s", "r"].map((id) => item(id, false))], limits);
  assert.equal(wide.get("x")?.cap, 2_000);
});

test("planCaps: 상한의 바닥은 minCap", () => {
  const limits = budgetLimits(4_000)!;
  const needs = Array.from({ length: 8 }, (_, index) => `n${index}`);
  const caps = planCaps([item("a", true, needs), ...needs.map((id) => item(id, false))], limits);
  assert.ok([...caps.values()].every((entry) => entry.cap >= minCap));
});
