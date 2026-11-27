/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthoringApi, queryString, type FetchInit } from "./index";

test("쿼리 문자열은 undefined 를 빼고 인코딩한다", () => {
  assert.equal(queryString({ researcherId: 7, limit: undefined }), "?researcherId=7");
  assert.equal(queryString({ researcherId: "common" }), "?researcherId=common");
  assert.equal(queryString({}), "");
});

test("계약 경로와 메서드", async () => {
  const calls: [string, FetchInit | undefined][] = [];
  const api = createAuthoringApi(async (path, init) => {
    calls.push([path, init]);
    return undefined as never;
  });
  const controller = new AbortController();
  await api.embeddingCheck({ draft: {} as never }, controller.signal);
  await api.candidates(null, 30);
  await api.listFindings(7);
  await api.updateQuery(3, { purpose: "verify" });
  await api.stats(7, 200);
  assert.deepEqual(calls.map(([path, init]) => `${init?.method ?? "GET"} ${path}`), [
    "POST /authoring/embedding-check",
    "GET /routing-queries/candidates?limit=30",
    "GET /routing-findings?targetKind=researcher&targetId=7",
    "PUT /routing-queries/3",
    "GET /authoring/stats?researcherId=7&runs=200"
  ]);
  assert.equal(calls[0][1]?.signal, controller.signal);
});
