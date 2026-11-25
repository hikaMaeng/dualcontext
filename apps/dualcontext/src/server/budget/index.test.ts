import assert from "node:assert/strict";
import test from "node:test";
import type { FitReport } from "dualcontext_domain/common";
import { budgetLimits } from "dualcontext_domain/server";
import { createBudget, maxFits } from "./index.js";

const report = (node: string): FitReport => ({ node, kind: "output", cap: 10, before: 20, after: 9, method: "cut", attempts: 0, keys: { total: 0, kept: 0 }, priority: { total: 0, kept: 0 }, added: 0 });

test("예산 기록: 상한 표와 맞춤 보고를 담고, 스냅샷은 복사본이며 원문은 줄였을 때만 담는다", () => {
  const budget = createBudget(budgetLimits(150_000), "small");
  budget.cap("item:i1", 6250);
  budget.record(report("item:i1"));
  const first = budget.snapshot();
  assert.deepEqual(first.caps, { "item:i1": 6250 });
  assert.equal(first.size, "small");
  assert.equal(first.original, undefined);
  budget.cap("item:i1", 1);
  assert.equal(first.caps["item:i1"], 6250);
  budget.original("원문");
  assert.equal(budget.snapshot().original, "원문");
});

test("예산 기록: 보고는 maxFits 개까지만 담고 나머지는 센다", () => {
  const budget = createBudget(null, null);
  for (let index = 0; index < maxFits + 5; index += 1) budget.record(report(`n${index}`));
  const snapshot = budget.snapshot();
  assert.equal(snapshot.fits.length, maxFits);
  assert.equal(snapshot.droppedFits, 5);
  assert.equal(snapshot.limits, null);
});
