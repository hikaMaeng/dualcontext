/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoutingQuery, RoutingQueryInput } from "dualcontext_domain/common";
import { baseDraft, fakeApi, flush, manualTimers, result } from "./fake";
import { RoutingStore } from "./index";

const saved = (id: number, input: RoutingQueryInput): RoutingQuery => ({ ...input, id, createdAt: "2026-11-27T00:00:00Z" });

test("폼이 렌더마다 같은 내용의 새 객체를 줘도 재계산을 예약하지 않고, 내용이 바뀔 때만 예약한다", async () => {
  const timers = manualTimers();
  let lints = 0;
  const api = fakeApi({
    researchers: async () => [],
    listQueries: async () => [],
    listChecks: async () => [],
    stats: async () => ({ researcherId: 7, window: { runs: 0, from: null, to: null }, selected: 0, zeroMaterialRate: null, nearMisses: [] }),
    listFindings: async () => [],
    lint: async () => {
      lints++;
      return { warnings: [] };
    }
  });
  const store = new RoutingStore(baseDraft, api, timers);
  await store.start();
  timers.runAll();
  await flush();
  assert.equal(lints, 1);
  store.setDraft({ ...baseDraft, keywords: [...baseDraft.keywords] });
  assert.equal(timers.pending(), 0);
  store.setDraft({ ...baseDraft, description: "법령 조문과 판례 해석" });
  assert.equal(timers.pending(), 1);
  timers.runAll();
  await flush();
  assert.equal(lints, 2);
  store.dispose();
});

test("질의를 더하면 재계산을 예약하고 받아 둔 예상 호출 수를 버린다", async () => {
  const timers = manualTimers();
  const api = fakeApi({
    researchers: async () => [],
    listQueries: async () => [],
    listChecks: async () => [],
    stats: async () => Promise.reject(new Error("x")),
    listFindings: async () => [],
    lint: async () => ({ warnings: [] }),
    embeddingCheck: async () => ({ ...result({ queries: 1 }), ms: 1 }),
    estimate: async () => ({ embeddingCalls: 1, chatCalls: 1, queries: 1 }),
    createQueries: async (body) => (Array.isArray(body) ? body : [body]).map((q, i) => saved(i + 1, q))
  });
  const store = new RoutingStore(baseDraft, api, timers);
  await store.start();
  timers.runAll();
  await flush();
  await store.check.loadEstimate();
  assert.ok(store.check.value.estimate);
  await store.queries.add([{ researcherId: 7, text: "새 질의", kind: "manual", purpose: "tune", expect: "select", expectedOthers: [], source: {} }]);
  assert.equal(store.check.value.estimate, null);
  assert.equal(timers.pending(), 1);
  timers.runAll();
  await flush();
  assert.equal(store.live.value.embedding?.metrics.all.queries, 1);
  store.dispose();
});

test("새 조사원 카드에서 만든 질의는 저장된 뒤 처음 읽을 때 서버로 옮긴다", async () => {
  const created: RoutingQueryInput[] = [];
  const api = fakeApi({
    researchers: async () => [],
    listQueries: async () => [],
    listChecks: async () => [],
    stats: async () => Promise.reject(new Error("x")),
    listFindings: async () => [],
    lint: async () => ({ warnings: [] }),
    createQueries: async (body) => {
      const list = Array.isArray(body) ? body : [body];
      created.push(...list);
      return list.map((q, i) => saved(i + 1, q));
    }
  });
  const store = new RoutingStore(baseDraft, api, manualTimers());
  store.adopt([{ researcherId: 7, text: "옮길 질의", kind: "manual", purpose: "verify", expect: "avoid", expectedOthers: [], source: {} }]);
  await store.start();
  assert.deepEqual(created.map((q) => [q.text, q.researcherId]), [["옮길 질의", 7]]);
  assert.equal(store.queries.value.items[0].id, 1);
  store.dispose();
});
