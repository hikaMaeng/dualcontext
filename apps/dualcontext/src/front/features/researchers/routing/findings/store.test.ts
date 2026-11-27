/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FindingTargetKind, RoutingFinding } from "dualcontext_domain/common";
import { baseDraft, context, fakeApi, manualTimers } from "../store/fake";
import { FindingsModel } from "./store";

const finding = (id: number, kind: FindingTargetKind, targetId: number): RoutingFinding => ({
  id, target: { kind, id: targetId }, observation: "o", evidence: { runIds: [], queries: [], reports: [] }, settings: null, author: "a", status: "open", createdAt: "x", updatedAt: `2026-11-0${id}`
});
const lists = { groups: async () => [{ id: 1, name: "기본", description: "", routerId: 3, procedureRouterId: null }], routers: async () => [{ id: 3, name: "전역", stage: { steps: [] } }] };

test("새 조사원도 소속 그룹 · 그룹 라우터 기록을 읽고, 지우면 목록에서 뺀다", async () => {
  const asked: string[] = [];
  const deleted: number[] = [];
  const api = fakeApi({
    ...lists,
    listFindings: async (kind, id) => {
      asked.push(`${kind}:${id}`);
      return kind === "group" ? [finding(1, "group", 1)] : [finding(2, "router", 3)];
    },
    deleteFinding: async (id) => void deleted.push(id)
  });
  const model = new FindingsModel(context(api, manualTimers(), { ...baseDraft, id: null }));
  await model.load();
  assert.deepEqual(asked, ["group:1", "router:3"]);
  assert.deepEqual(model.value.items.map((f) => f.id), [2, 1]);
  await model.remove(1);
  assert.deepEqual(deleted, [1]);
  assert.deepEqual(model.value.items.map((f) => f.id), [2]);
});

test("새 기록은 고른 대상으로 올린다", async () => {
  const created: unknown[] = [];
  const api = fakeApi({
    ...lists,
    listFindings: async () => [],
    createFinding: async (input) => {
      created.push(input.target);
      return { ...input, id: 5, createdAt: "", updatedAt: "" };
    }
  });
  const model = new FindingsModel(context(api, manualTimers()));
  await model.load();
  assert.deepEqual(model.value.targets.map((x) => x.kind), ["researcher", "group", "router"]);
  assert.equal(await model.add("라우터 프롬프트가 이름을 요구한다", "admin-ui", "router"), true);
  assert.deepEqual(created, [{ kind: "router", id: 3 }]);
});
