import assert from "node:assert/strict";
import test from "node:test";
import { budgetLimits, materialsCap, minCap, planCaps } from "./index.js";

const item = (id: string, top: boolean, needs: string[] = []) => ({ id, top, needs });
const leaves = (ids: string[]) => ids.map((id) => item(id, false));

test("budgetLimits: 150k 창은 노드 몫 50k = 추론 8k + 틀 2k + 자료 최소 6.25k + 출력 33.75k, 나머지 100k 가 의존 글의 몫", () => {
  assert.deepEqual(budgetLimits(150_000), { window: 150_000, reserve: 50_000, root: 100_000, reasoning: 8_000, frame: 2_000, input: 142_000, materials: 6_250, node: 33_750 });
});

test("budgetLimits: 창이 0 이하이거나 없으면 예산을 쓰지 않는다", () => {
  assert.equal(budgetLimits(0), null);
  assert.equal(budgetLimits(undefined), null);
});

test("budgetLimits: 작은 창에서도 몫이 음수가 되지 않고 합이 창과 맞는다", () => {
  for (const window of [4_000, 8_000, 16_000, 32_000, 64_000]) {
    const limits = budgetLimits(window);
    assert.ok(limits && limits.materials > 0 && limits.node > 0, String(window));
    assert.equal(limits.reserve + limits.root, window);
    assert.equal(limits.node + limits.reasoning + limits.frame + limits.materials, limits.reserve);
  }
});

test("planCaps: 의존 3개인 노드의 의존 글은 (창 - 자기 몫)/3 이다. 그보다 작은 상한은 두지 않는다", () => {
  const limits = budgetLimits(150_000)!;
  const caps = planCaps([item("a", true, ["b", "c", "d"]), ...leaves(["b", "c", "d"])], limits);
  assert.equal(caps.get("b")?.cap, 33_333);
  assert.equal(caps.get("a")?.share, 33_333);
  assert.equal(caps.get("a")?.cap, 33_750);
});

test("planCaps: 어떤 노드도 받는 의존 글 + 출력 + 추론 + 틀 + 자료 최소 몫이 창을 넘지 않는다", () => {
  for (const window of [8_000, 32_000, 150_000]) {
    const limits = budgetLimits(window)!;
    const fixed = limits.reasoning + limits.frame + limits.materials;
    for (const count of [1, 2, 3, 8]) {
      const needs = Array.from({ length: count }, (_, index) => `n${index}`);
      const caps = planCaps([item("a", true, needs), ...leaves(needs)], limits);
      const received = needs.reduce((sum, id) => sum + caps.get(id)!.cap, 0);
      assert.ok(received + caps.get("a")!.cap + fixed <= window, `${window}/${count}`);
      for (const id of needs) assert.ok(caps.get(id)!.cap + fixed <= window, `leaf ${window}/${count}`);
    }
  }
});

test("planCaps: 최상위 아이템은 조립 몫(root/최상위 수)을 넘지 않고, 보강 몫(pendingTops)도 미리 뺀다", () => {
  const limits = budgetLimits(150_000)!;
  const tops = Array.from({ length: 16 }, (_, index) => item(`t${index}`, true));
  assert.equal(planCaps(tops, limits).get("t0")?.cap, 6_250);
  assert.equal(planCaps(tops.slice(0, 4), limits, 12).get("t0")?.cap, 6_250);
  assert.equal(planCaps(tops.slice(0, 2), limits).get("t0")?.cap, 50_000);
});

test("planCaps: 여러 부모가 쓰는 노드는 가장 작은 몫을 따른다", () => {
  const limits = budgetLimits(24_000)!; // root 16,000
  const wide = ["x", "y", "z", "w", "v", "u", "s", "r"];
  const caps = planCaps([item("a", true, ["x"]), item("b", true, wide), ...leaves(wide)], limits);
  assert.equal(caps.get("x")?.cap, 2_000);
});

test("planCaps: 상한의 바닥은 minCap", () => {
  const limits = budgetLimits(4_000)!;
  const needs = Array.from({ length: 8 }, (_, index) => `n${index}`);
  const caps = planCaps([item("a", true, needs), ...leaves(needs)], limits);
  assert.ok([...caps.values()].every((entry) => entry.cap >= minCap));
});

test("materialsCap: 의존 글을 덜 받으면 자료 몫이 늘고, 다 받아도 최소 몫은 남는다", () => {
  const limits = budgetLimits(150_000)!;
  assert.equal(materialsCap(limits, 0), 106_250);
  assert.equal(materialsCap(limits, 40_000, 100_000), 66_250);
  assert.equal(materialsCap(limits, 100_000), 6_250);
  assert.equal(materialsCap(limits, 130_000), 6_250);
});
