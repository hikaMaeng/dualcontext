/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { EmbeddingCheckRequest, RoutingCheck, RoutingCheckRequest, RoutingFindingInput, SuggestRequest } from "dualcontext_domain/common";
import { check, context, fakeApi, flush, manualTimers, metrics } from "../store/fake";
import { ImproveModel } from "./store";

test("개선 제안은 점검 id 로 받고, 재측정은 지금 초안과 적용 초안을 같은 세트로 재 확인용 악화를 표시한다", async () => {
  const requests: SuggestRequest[] = [];
  const measured: string[] = [];
  const api = fakeApi({
    suggest: async (request: SuggestRequest) => {
      requests.push(request);
      return { drafts: [], improvements: [{ diagnosis: "below-min-score", queries: ["q"], proposal: { description: "넓힌 설명" }, evidence: [{ kind: "run", ref: "36", excerpt: "" }] }] };
    },
    embeddingCheck: async (request: EmbeddingCheckRequest) => {
      measured.push(request.draft.description);
      const widened = request.draft.description === "넓힌 설명";
      const m = (positive: number) => metrics({ queries: 2, positiveSelectRate: positive });
      return { rows: [], metrics: { all: m(widened ? 1 : 0.5), tune: m(widened ? 1 : 0.5), verify: m(widened ? 0.5 : 1) }, baseline: null, ms: 1 };
    }
  });
  const model = new ImproveModel(context(api, manualTimers()));
  await model.suggest(12);
  assert.equal(requests[0].mode, "improve");
  assert.equal(requests[0].checkId, 12);
  await model.measure(0);
  assert.deepEqual(measured.sort(), ["넓힌 설명", "법령 조문 해석"].sort());
  assert.deepEqual(model.value.measures[0].worsened, ["positiveSelectRate"]);
  model.markApplied(0);
  model.markApplied(0);
  assert.deepEqual(model.value.applied, [0]);
});

test("LLM 거절 진단은 임베딩 + LLM 점검 두 개로 재 전 · 후 점검 id 를 분석 기록에 남긴다", async () => {
  const timers = manualTimers();
  const started: RoutingCheckRequest[] = [];
  const recorded: RoutingFindingInput[] = [];
  const done = (id: number, positive: number): RoutingCheck => {
    const c = check(id, "done");
    const m = metrics({ queries: 2, positiveSelectRate: positive });
    return { ...c, result: { rows: [], metrics: { all: m, tune: m, verify: m }, baseline: null } };
  };
  const api = fakeApi({
    suggest: async () => ({ drafts: [], improvements: [{ diagnosis: "llm-rejected", queries: [], proposal: { description: "범위 명시" }, evidence: [] }] }),
    embeddingCheck: async () => ({ rows: [], metrics: { all: metrics(), tune: metrics(), verify: metrics() }, baseline: null, ms: 1 }),
    startCheck: async (request: RoutingCheckRequest) => {
      started.push(request);
      return check(started.length === 1 ? 20 : 21, "running");
    },
    getCheck: async (id: number) => done(id, id === 20 ? 1 : 0.5)
  });
  const model = new ImproveModel(context(api, timers), async (input) => {
    recorded.push(input);
    return { ...input, id: 77, createdAt: "", updatedAt: "" };
  });
  await model.suggest(12);
  const running = model.measure(0, 3);
  for (let i = 0; i < 5 && timers.pending() === 0; i++) await flush();
  timers.runAll();
  await running;
  assert.deepEqual(started.map((r) => [r.stages, r.repeats, r.draft.description]), [[["embedding", "llm"], 3, "법령 조문 해석"], [["embedding", "llm"], 3, "범위 명시"]]);
  const m = model.value.measures[0];
  assert.equal(m.mode, "check");
  assert.deepEqual(m.checks, { before: 20, after: 21 });
  assert.deepEqual(m.worsened, ["positiveSelectRate"]);
  assert.equal(m.findingId, 77);
  const settings = recorded[0].settings as Record<string, unknown>;
  assert.equal(settings.beforeCheckId, 20);
  assert.equal(settings.afterCheckId, 21);
  assert.equal(settings.sourceCheckId, 12);
});
