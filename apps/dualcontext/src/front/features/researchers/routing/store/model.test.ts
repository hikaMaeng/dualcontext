/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { baseDraft, check } from "./fake";
import { draftFingerprint, isTerminal, queriesFingerprint, stableJson, staleReason } from "./model";

test("초안 지문은 객체 키 순서와 무관하고, 라우팅에 영향을 주는 필드가 바뀌면 달라진다", () => {
  const reordered = { routing: null, router: null, enabled: true, groupId: 1, config: { topK: 3, datasetId: 1 }, type: "pgvector" as const, keywords: ["법"], description: "법령 조문 해석", name: "법령", id: 7 };
  assert.equal(draftFingerprint(reordered), draftFingerprint(baseDraft));
  assert.notEqual(draftFingerprint({ ...baseDraft, description: "법령 조문 해석." }), draftFingerprint(baseDraft));
  assert.notEqual(draftFingerprint({ ...baseDraft, routing: { examples: ["임대차"] } }), draftFingerprint(baseDraft));
  assert.equal(draftFingerprint({ ...baseDraft, routing: undefined }), draftFingerprint(baseDraft));
});

test("stableJson 은 undefined 필드를 뺀다", () => {
  assert.equal(stableJson({ b: 1, a: undefined, c: [1, { y: 2, x: 1 }] }), '{"b":1,"c":[1,{"x":1,"y":2}]}');
});

test("질의 지문은 글 · 기대 · 목적이 바뀌면 달라진다", () => {
  const q = { researcherId: 7, text: "a", kind: "manual" as const, purpose: "tune" as const, expect: "select" as const, expectedOthers: [], source: {} };
  assert.equal(queriesFingerprint([q]), queriesFingerprint([{ ...q, source: { generator: "manual" } }]));
  assert.notEqual(queriesFingerprint([q]), queriesFingerprint([{ ...q, purpose: "verify" }]));
});

test("오래됨: 서버 stale 이 먼저, 아니면 화면 초안과 점검 초안이 다를 때", () => {
  assert.equal(staleReason(check(1, "done"), baseDraft), null);
  assert.equal(staleReason({ ...check(1, "done"), stale: true }, baseDraft), "server");
  assert.equal(staleReason(check(1, "done"), { ...baseDraft, keywords: ["법", "조문"] }), "draft");
});

test("끝난 상태만 폴링을 멈춘다", () => {
  assert.deepEqual((["queued", "running", "done", "failed", "cancelled"] as const).map(isTerminal), [false, false, true, true, true]);
});
