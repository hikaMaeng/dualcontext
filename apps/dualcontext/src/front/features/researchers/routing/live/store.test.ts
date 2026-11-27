/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { EmbeddingCheckRequest } from "dualcontext_domain/common";
import { baseDraft, context, fakeApi, flush, manualTimers, result } from "../store/fake";
import { LiveModel } from "./store";

const query = { researcherId: 7, text: "임대차 갱신", kind: "manual" as const, purpose: "tune" as const, expect: "select" as const, expectedOthers: [], source: {} };

test("타이핑 중 여러 번 바뀌어도 마지막 입력 뒤 한 번만 계산한다(디바운스)", async () => {
  const timers = manualTimers();
  const calls: string[] = [];
  const api = fakeApi({
    lint: async () => ({ warnings: [] }),
    embeddingCheck: async (request: EmbeddingCheckRequest) => {
      calls.push(request.draft.description);
      return { ...result({ queries: 1 }), ms: 3 };
    }
  });
  let draft = baseDraft;
  const live = new LiveModel({ ...context(api, timers), draft: () => draft, queryInputs: () => [query] });
  for (const description of ["a", "ab", "abc"]) {
    draft = { ...baseDraft, description };
    live.schedule(description);
  }
  assert.equal(timers.pending(), 1);
  assert.equal(live.value.status, "pending");
  timers.runAll();
  await flush();
  assert.deepEqual(calls, ["abc"]);
  assert.equal(live.value.status, "done");
  assert.equal(live.value.computedFor, "abc");
  live.schedule("abc");
  assert.equal(timers.pending(), 0, "같은 입력은 다시 계산하지 않는다");
});

test("새 계산이 시작되면 진행 중인 이전 계산을 취소하고, 늦게 온 이전 응답은 버린다", async () => {
  const timers = manualTimers();
  const signals: AbortSignal[] = [];
  const resolvers: ((value: unknown) => void)[] = [];
  const api = fakeApi({
    lint: async () => ({ warnings: [] }),
    embeddingCheck: (request: EmbeddingCheckRequest, signal?: AbortSignal) => {
      signals.push(signal as AbortSignal);
      return new Promise((resolve) => resolvers.push(() => resolve({ ...result({ queries: Number(request.draft.description.length) }), ms: 1 }))) as never;
    }
  });
  let draft = { ...baseDraft, description: "first" };
  const live = new LiveModel({ ...context(api, timers), draft: () => draft, queryInputs: () => [query] });
  live.schedule("k1");
  timers.runAll();
  await flush();
  draft = { ...baseDraft, description: "second!" };
  live.schedule("k2");
  timers.runAll();
  await flush();
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
  assert.equal(live.value.aborted, 1);
  resolvers[1]({});
  await flush();
  resolvers[0]({});
  await flush();
  assert.equal(live.value.computedFor, "k2");
  assert.equal(live.value.embedding?.metrics.all.queries, "second!".length);
});

test("질의가 없으면 임베딩 점검은 부르지 않고 정적 검사만 받는다", async () => {
  const timers = manualTimers();
  const api = fakeApi({ lint: async () => ({ warnings: [{ code: "short-description", value: 6, threshold: 40 }] }) });
  const live = new LiveModel(context(api, timers));
  await live.refresh("k");
  assert.equal(live.value.embedding, null);
  assert.equal(live.value.lint?.warnings[0].code, "short-description");
});

test("dispose 는 대기 타이머를 지운다", () => {
  const timers = manualTimers();
  const live = new LiveModel(context(fakeApi({}), timers));
  live.schedule("k");
  live.dispose();
  assert.equal(timers.pending(), 0);
});
