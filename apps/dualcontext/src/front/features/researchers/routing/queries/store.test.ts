/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoutingQuery, RoutingQueryInput } from "dualcontext_domain/common";
import { baseDraft, context, fakeApi, manualTimers } from "../store/fake";
import { QueriesModel } from "./store";

const saved = (id: number, input: RoutingQueryInput): RoutingQuery => ({ ...input, id, createdAt: "2026-11-27T00:00:00Z" });
const input = (text: string): RoutingQueryInput => ({ researcherId: 7, text, kind: "manual", purpose: "tune", expect: "select", expectedOthers: [], source: { generator: "manual" } });

test("저장된 조사원: 자기 세트 + 공통 세트를 읽고, 추가는 서버에 만든다. 중복 글은 다시 만들지 않는다", async () => {
  let next = 10;
  const created: RoutingQueryInput[][] = [];
  const api = fakeApi({
    listQueries: async (id) => (id === "common" ? [saved(1, { ...input("무관"), researcherId: null, kind: "unrelated", expect: "avoid" })] : [saved(2, input("법령 해석"))]),
    createQueries: async (body) => {
      const list = Array.isArray(body) ? body : [body];
      created.push(list);
      return list.map((q) => saved(next++, q));
    }
  });
  const model = new QueriesModel(context(api, manualTimers()));
  await model.load();
  assert.deepEqual(model.value.items.map((q) => [q.text, q.common]), [["법령 해석", false], ["무관", true]]);
  await model.add([input("새 질의"), input("법령 해석")]);
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].map((q) => q.text), ["새 질의"]);
  assert.equal(model.value.items.at(-1)?.id, 10);
});

test("새 조사원: 질의는 화면에만 두고(id null), 공통 세트는 고치거나 지울 수 없다", async () => {
  const api = fakeApi({ listQueries: async () => [saved(1, { ...input("무관"), researcherId: null })] });
  const model = new QueriesModel(context(api, manualTimers(), { ...baseDraft, id: null }));
  await model.load();
  await model.add([input("로컬")]);
  assert.equal(model.value.items.length, 2);
  assert.equal(model.value.items[1].id, null);
  await model.update(1, { purpose: "verify" });
  assert.equal(model.value.items[1].purpose, "verify");
  await model.remove(0);
  assert.equal(model.value.items.length, 2, "공통 세트는 그대로");
  await model.remove(1);
  assert.equal(model.value.items.length, 1);
});

test("가져오기: 저장된 조사원은 세트마다 import 를 부르고 추가 · 건너뜀 수를 남긴다", async () => {
  const calls: string[] = [];
  const api = fakeApi({
    importQueries: async (request) => {
      calls.push(`${request.set}:${request.items.length}`);
      return request.items.map((item, index) => saved(100 + index, { ...input(item.text), kind: "imported", expect: item.expect }));
    }
  });
  const model = new QueriesModel(context(api, manualTimers()));
  await model.importText(JSON.stringify([{ set: "calibration", query: "법령 질문", topics: [["법령"]], allowed: [] }, { set: "heldout", query: "의학", topics: [["의학"]], allowed: [] }, { query: "" }]), "x");
  assert.deepEqual(calls, ["calibration:1", "heldout:1"]);
  assert.deepEqual(model.value.import, { status: "done", error: null, added: 2, skipped: 1 });
});

test("쓰기 실패는 writeFailed 로 알리고 목록은 바꾸지 않는다", async () => {
  const api = fakeApi({ createQueries: async () => Promise.reject(new Error("500")) });
  const model = new QueriesModel(context(api, manualTimers()));
  await model.add([input("x")]);
  assert.equal(model.value.writeFailed, true);
  assert.equal(model.value.items.length, 0);
});
