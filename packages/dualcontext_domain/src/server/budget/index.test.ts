import assert from "node:assert/strict";
import test from "node:test";
import { budgetLimits, headingReserve, inputShare, minCap, planCaps } from "./index.js";

const item = (id: string, top: boolean, needs: string[] = []) => ({ id, top, needs });
const leaves = (ids: string[]) => ids.map((id) => item(id, false));

test("budgetLimits: 150k 창 = 틀 1k + 출력 여유 49.5k(33%, 추론 8k 포함) + 입력 예산 99.5k", () => {
  assert.deepEqual(budgetLimits(150_000), { window: 150_000, reserve: 49_500, root: 99_500, reasoning: 8_000, frame: 1_000, input: 142_000, node: 41_500 });
});

test("budgetLimits: 창이 0 이하이거나 없으면 예산을 쓰지 않는다", () => {
  assert.equal(budgetLimits(0), null);
  assert.equal(budgetLimits(undefined), null);
});

test("budgetLimits: 작은 창에서도 몫이 음수가 되지 않고 합이 창과 맞는다", () => {
  for (const window of [4_000, 8_000, 16_000, 32_000, 64_000]) {
    const limits = budgetLimits(window);
    assert.ok(limits && limits.root > 0 && limits.node > 0, String(window));
    assert.equal(limits.reserve + limits.root + limits.frame, window);
    assert.equal(limits.node + limits.reasoning, limits.reserve);
  }
});

test("planCaps: 의존 2개인 노드는 입력 예산을 조사원 : 의존 : 의존 = 1:1:1 로 나누고, 의존 글의 상한이 그 몫이다", () => {
  const limits = budgetLimits(150_000)!;
  const caps = planCaps([item("a", true, ["b", "c"]), ...leaves(["b", "c"])], limits);
  assert.equal(caps.get("a")?.share, 33_166);
  assert.deepEqual(["b", "c"].map((id) => caps.get(id)?.cap), [33_166, 33_166]);
  assert.equal(inputShare(limits, 2), 33_166);
  assert.equal(inputShare(limits, 0), 99_500);
});

test("planCaps: 어떤 노드도 조사원 몫 + 받는 의존 글 + 출력 여유 + 틀이 창을 넘지 않는다", () => {
  for (const window of [8_000, 32_000, 150_000]) {
    const limits = budgetLimits(window)!;
    for (const count of [1, 2, 3, 8]) {
      const needs = Array.from({ length: count }, (_, index) => `n${index}`);
      const caps = planCaps([item("a", true, needs), ...leaves(needs)], limits);
      const received = needs.reduce((sum, id) => sum + caps.get(id)!.cap, 0);
      assert.ok(inputShare(limits, count) + received + limits.reserve + limits.frame <= window, `${window}/${count}`);
      for (const id of [...needs, "a"]) assert.ok(caps.get(id)!.cap <= limits.node, `${id} ${window}/${count}`);
    }
  }
});

test("planCaps: 최상위 아이템은 조립 몫(root/최상위 수)을 넘지 않고, 보강 몫(pendingTops)도 미리 뺀다", () => {
  const limits = budgetLimits(150_000)!;
  const tops = Array.from({ length: 16 }, (_, index) => item(`t${index}`, true));
  assert.equal(planCaps(tops, limits).get("t0")?.cap, 6_218);
  assert.equal(planCaps(tops.slice(0, 4), limits, 12).get("t0")?.cap, 6_218);
  assert.equal(planCaps(tops.slice(0, 2), limits).get("t0")?.cap, 41_500);
});

test("planCaps: 크기 인자가 있으면 최상위가 그 크기를 나눠 갖고(제목 몫 제외), 사전 아이템의 상한은 그대로다", () => {
  const limits = budgetLimits(150_000)!;
  // 1차 3개, a 는 2차 x · y 에, x 는 3차 p · q 에 의존한다.
  const items = [item("a", true, ["x", "y"]), item("b", true), item("c", true), item("x", false, ["p", "q"]), item("y", false), item("p", false), item("q", false)];
  const sized = planCaps(items, limits, 0, 12_000);
  assert.deepEqual(["a", "b", "c"].map((id) => sized.get(id)!.cap), Array(3).fill(4_000 - headingReserve));
  const plain = planCaps(items, limits);
  for (const id of ["x", "y", "p", "q"]) assert.deepEqual(sized.get(id), plain.get(id), id);
  // 예: 40k 를 1차 4개가 나누고 2 · 3차는 직전 부모의 의존 몫만 따른다.
  const forty = planCaps([item("a", true, ["x", "y"]), item("b", true), item("c", true), item("d", true), item("x", false, ["p", "q"]), item("y", false), item("p", false), item("q", false)], limits, 0, 40_000);
  assert.deepEqual(["a", "b", "c", "d"].map((id) => forty.get(id)!.cap), Array(4).fill(10_000 - headingReserve));
  assert.deepEqual(["x", "y", "p", "q"].map((id) => forty.get(id)!.cap), Array(4).fill(33_166));
  assert.equal(sized.get("a")!.share, 33_166);
});

test("planCaps: 크기 인자는 보강 몫도 미리 빼고, 창의 몫보다 클 수 없으며, 바닥 아래로 내려가지 않는다", () => {
  const limits = budgetLimits(150_000)!;
  const tops = ["a", "b", "c"].map((id) => item(id, true));
  assert.equal(planCaps(tops, limits, 2, 12_000).get("a")!.cap, 2_400 - headingReserve);
  assert.equal(planCaps(tops, budgetLimits(8_000)!, 0, 12_000).get("a")!.cap, Math.floor(budgetLimits(8_000)!.root / 3) - headingReserve);
  assert.equal(planCaps(Array.from({ length: 10 }, (_, index) => item(`t${index}`, true)), limits, 0, 1_500).get("t0")!.cap, minCap);
});

test("planCaps: 여러 부모가 쓰는 노드는 가장 작은 몫을 따른다", () => {
  const limits = budgetLimits(24_000)!;
  const wide = ["x", "y", "z", "w", "v", "u", "s", "r"];
  const caps = planCaps([item("a", true, ["x"]), item("b", true, wide), ...leaves(wide)], limits);
  assert.equal(caps.get("x")?.cap, Math.floor(limits.root / 9));
});

test("planCaps: 상한의 바닥은 minCap", () => {
  const limits = budgetLimits(4_000)!;
  const needs = Array.from({ length: 8 }, (_, index) => `n${index}`);
  const caps = planCaps([item("a", true, needs), ...leaves(needs)], limits);
  assert.ok([...caps.values()].every((entry) => entry.cap >= minCap));
});
