import assert from "node:assert/strict";
import test from "node:test";
import type { DatasetSearchHit } from "dualcontext_domain/common";
import { candidateCount, efSearchFor, identifierEnabled, numberRefsEnabled, pickHits } from "./select.js";

const hit = (id: number, docId: string, score: number | null, title = `t${id}`): DatasetSearchHit => ({ id, docId, sourceId: docId, chunkIndex: id, title, body: `b${id}`, score, ...(score === null ? { match: "identifier" as const } : {}) });

test("행 id 로 중복을 없앤다: 제목이 같아도 다른 행이면 둘 다 남는다(옛 경로는 제목으로 없앴다)", () => {
  const vector = [hit(1, "a", 0.9, "같은 제목"), hit(2, "a", 0.8, "같은 제목"), hit(1, "a", 0.9, "같은 제목")];
  assert.deepEqual(pickHits([], vector, { topK: 3, perDoc: 2, minScore: 0 }).map((item) => item.id), [1, 2]);
});

test("문서당 perDoc 개까지만", () => {
  const vector = [hit(1, "a", 0.95), hit(2, "a", 0.94), hit(3, "a", 0.93), hit(4, "b", 0.9), hit(5, "c", 0.8)];
  assert.deepEqual(pickHits([], vector, { topK: 3, perDoc: 1, minScore: 0 }).map((item) => item.id), [1, 4, 5]);
  assert.deepEqual(pickHits([], vector, { topK: 3, perDoc: 2, minScore: 0 }).map((item) => item.id), [1, 2, 4]);
});

test("minScore 미만 벡터 결과는 버리고 식별자 일치는 점수 없이 남긴다", () => {
  const vector = [hit(1, "a", 0.8), hit(2, "b", 0.5), hit(3, "c", 0.3)];
  assert.deepEqual(pickHits([], vector, { topK: 3, perDoc: 2, minScore: 0.5 }).map((item) => item.id), [1, 2]);
  assert.deepEqual(pickHits([hit(9, "z", null)], vector, { topK: 3, perDoc: 2, minScore: 0.9 }).map((item) => item.id), [9]);
});

test("식별자 일치는 앞에 두고 topK + 최대 3개까지, 같은 행은 한 번, perDoc 에 함께 센다", () => {
  const exact = [hit(10, "x", null), hit(11, "y", null), hit(12, "z", null), hit(13, "w", null), hit(1, "a", null)];
  const vector = [hit(1, "a", 0.9), hit(2, "b", 0.8), hit(3, "c", 0.7)];
  const picked = pickHits(exact, vector, { topK: 2, perDoc: 2, minScore: 0 });
  assert.deepEqual(picked.map((item) => item.id), [10, 11, 12, 13, 1]);
  const one = pickHits([hit(7, "a", null)], [hit(8, "a", 0.9), hit(9, "a", 0.8), hit(2, "b", 0.7)], { topK: 2, perDoc: 2, minScore: 0 });
  assert.deepEqual(one.map((item) => item.id), [7, 8, 2]);
});

test("HNSW 후보 수는 topK × 8, ef_search 는 후보 수에 맞추되 40 이상 1,000 이하", () => {
  assert.equal(candidateCount(3), 24);
  assert.equal(efSearchFor(3), 40);
  assert.equal(efSearchFor(10), 80);
  assert.equal(efSearchFor(50), 400);
  assert.equal(efSearchFor(200), 1000);
});

test("식별자 검색: 명시값이 우선, 없으면 행 수 5,000 이하에서만 켠다", () => {
  assert.equal(identifierEnabled(undefined, 5000), true);
  assert.equal(identifierEnabled(undefined, 5001), false);
  assert.equal(identifierEnabled(true, 1_000_000), true);
  assert.equal(identifierEnabled(false, 10), false);
});

test("번호 참조: 번호 열이 실제로 있을 때만(매핑의 원본 ID 템플릿 · 기존 테이블의 idColumn 선언)", () => {
  assert.equal(numberRefsEnabled(null), false);
  assert.equal(numberRefsEnabled({ mapping: null }), false);
  assert.equal(numberRefsEnabled({ source: { kind: "upload", uploadId: "u", files: ["a.csv"] }, mapping: { title: "", body: "{a}", embedText: "", sourceId: "" } }), false);
  assert.equal(numberRefsEnabled({ source: { kind: "upload", uploadId: "u", files: ["a.csv"] }, mapping: { title: "", body: "{a}", embedText: "", sourceId: " {id} " } }), true);
  assert.equal(numberRefsEnabled({ source: { kind: "folder", path: "p", include: [], exclude: [] }, mapping: null }), false);
  assert.equal(numberRefsEnabled({ source: { kind: "table", table: "ds_x" }, mapping: null }), false);
  assert.equal(numberRefsEnabled({ source: { kind: "table", table: "ds_x", idColumn: false }, mapping: null }), false);
  assert.equal(numberRefsEnabled({ source: { kind: "table", table: "ds_x", idColumn: true }, mapping: null }), true);
});
