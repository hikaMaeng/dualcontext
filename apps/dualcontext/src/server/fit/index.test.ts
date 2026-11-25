import assert from "node:assert/strict";
import test from "node:test";
import { budgetLimits } from "dualcontext_domain/server";
import type { NodeSink } from "../plan/calls/index.js";
type RunDetailNodePatch = Parameters<NodeSink>[1];
import { createBudget } from "../budget/index.js";
import type { ModelClient } from "../model/index.js";
import { countTokens } from "../tokens/counter/index.js";
import { createLedger } from "../tokens/ledger/index.js";
import { withUsage } from "../tokens/scope/index.js";
import { fitOutput } from "./index.js";

const body = (index: number) => `[R1-${index}] 항목 ${index}\n서버 ${index} 의 값은 ${1000 + index} 이고 설정 maxItems${index} 는 ${index * 7 + 10} 이다. ` + "배경 설명이 길게 이어진다. ".repeat(40);
const long = [1, 2, 3, 4].map(body).join("\n\n");

const fakeModel = (answer: (prompt: string) => string) => {
  const prompts: string[] = [];
  const model = {
    chat: async (prompt: string) => (prompts.push(prompt), answer(prompt)),
    chatDetailed: async (prompt: string) => ({ text: (prompts.push(prompt), answer(prompt)), attempts: 1 })
  } as unknown as ModelClient;
  return { model, prompts };
};

test("fitOutput: 상한 안이면 모델을 부르지 않고 보고도 남기지 않는다(최종 맞춤 제외)", async () => {
  const { model, prompts } = fakeModel(() => "x");
  const budget = createBudget(budgetLimits(150_000), null);
  const text = await fitOutput({ model, budget }, { node: "item:i1", kind: "output", text: "짧다 1234", cap: 1000, query: "q" });
  assert.equal(text, "짧다 1234");
  assert.equal(prompts.length, 0);
  assert.equal(budget.snapshot().fits.length, 0);
  await fitOutput({ model, budget }, { node: "fit", kind: "final", text: "짧다 1234", cap: 1000, query: "q" });
  assert.equal(budget.snapshot().fits[0]?.method, "as-is");
});

test("fitOutput: 넘으면 모델이 줄이고, 보고 · 노드 문서의 축약 호출 · 장부의 fit 단계가 남는다", async () => {
  const summary = "[R1-1] 서버 1 의 값은 1001, 설정 maxItems1 은 17. [R1-2] 서버 2 의 값은 1002.";
  const { model, prompts } = fakeModel(() => summary);
  const budget = createBudget(budgetLimits(150_000), "small");
  const patches: { key: string; patch: RunDetailNodePatch }[] = [];
  const ledger = createLedger();
  const out = await withUsage({ ledger }, () =>
    fitOutput({ model, budget, onNode: (key, patch) => patches.push({ key, patch }) }, { node: "item:i1", kind: "output", text: long, cap: countTokens(summary) + 20, query: "maxItems1" })
  );
  assert.equal(out, summary);
  assert.equal(prompts.length, 1);
  const report = budget.snapshot().fits[0];
  assert.equal(report.method, "compressed");
  assert.equal(report.kind, "output");
  assert.ok(report.before > report.cap && report.after <= report.cap);
  assert.equal(patches[0].key, "item:i1");
  assert.equal(patches[0].patch.fitCalls?.[0].purpose, "fit");
  assert.equal(patches[0].patch.fitCalls?.[0].response, summary);
});

test("fitOutput: 모델이 실패하면 단락 덜어내기로 상한 안에 맞추고 이유를 남긴다", async () => {
  const model = { chat: async () => { throw new Error("서버 꺼짐"); }, chatDetailed: async () => { throw new Error("서버 꺼짐"); } } as unknown as ModelClient;
  const budget = createBudget(budgetLimits(150_000), null);
  const out = await fitOutput({ model, budget }, { node: "item:i2", kind: "output", text: long, cap: 300, query: "서버 2" });
  const report = budget.snapshot().fits[0];
  assert.equal(report.method, "cut");
  assert.equal(report.error, "서버 꺼짐");
  assert.ok(countTokens(out) <= 300);
});
