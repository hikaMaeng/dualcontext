import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test, { after, before } from "node:test";
import express from "express";
import type pg from "pg";
import { datasetChunkingDefaults, datasetEmbeddingDefaults, type Dataset, type DatasetBuild } from "dualcontext_domain/common";
import { createDatasetBuilder, type DatasetBuilder } from "../../datasets/build/index.js";
import { createTestSchema, fakeChunk, mockModel, skipWithoutDatabase, testDocument } from "../../datasets/testing/index.js";
import type { DatasetContext } from "../../datasets/types.js";
import type { HfClient } from "../../huggingface/index.js";
import { datasetsRouter } from "./index.js";

// 데이터셋 관리 API 계약(dualcontext_domain 의 dataset/api.ts): 상태 코드 · 본문. 출처 · 청킹은 모의 포트, 임베딩은 모의 모델, DB 는 진짜.
let pool: pg.Pool;
let drop: () => Promise<void>;
let base = "";
let close: () => Promise<void> = async () => undefined;
let builder: DatasetBuilder;

before(async () => {
  if (skipWithoutDatabase) return;
  ({ pool, drop } = await createTestSchema(`dc_dsapi_${process.pid}`));
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-6": 6, "ai-default": 5 } });
  const ctx: DatasetContext = { pool, model, dataDir: tmpdir(), hf: {} as HfClient };
  const documents = [testDocument("a", "사과 문단\n\n배 문단"), testDocument("b", "포도 문단")];
  builder = createDatasetBuilder(ctx, {
    ports: {
      async *readDocuments() {
        yield* documents;
      },
      resolveRevision: async () => ({ kind: "files", files: [] }),
      countDocuments: async () => documents.length,
      counterFor: async () => ({ name: "mock", count: (text: string) => text.length }),
      chunkDocument: (document) => fakeChunk(document)
    }
  });
  const app = express();
  app.use(express.json());
  app.use(datasetsRouter(ctx, builder));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise((resolve) => server.close(() => resolve()));
});
after(async () => {
  if (skipWithoutDatabase) return;
  await builder.close();
  await close();
  await drop();
});

const call = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: response.status === 204 ? null : ((await response.json()) as any) };
};

const input = (name: string, embedding = {}) => ({
  name,
  source: { kind: "upload", uploadId: "0123456789abcdef0123456789abcdef", files: ["a.md"] },
  mapping: null,
  chunking: datasetChunkingDefaults,
  embedding: { ...datasetEmbeddingDefaults, model: "mock-6", dimensions: 6, ...embedding }
});

test("데이터셋 CRUD · 검사 · 이름 중복 409 · 없는 것 404", { skip: skipWithoutDatabase }, async () => {
  assert.equal((await call("POST", "/datasets", { name: "" })).status, 400);
  assert.equal((await call("POST", "/datasets", input("big", { dimensions: 3072 }))).status, 400);
  const created = await call("POST", "/datasets", input("과일"));
  assert.equal(created.status, 201);
  const dataset = created.body as Dataset;
  assert.deepEqual([dataset.readiness, dataset.activeBuildId, dataset.latestBuild, dataset.usedBy], ["empty", null, null, []]);
  assert.equal((await call("POST", "/datasets", input("과일"))).status, 409);
  assert.equal((await call("GET", "/datasets")).body.length, 1);
  assert.equal((await call("GET", `/datasets/${dataset.id}`)).body.name, "과일");
  assert.equal((await call("GET", "/datasets/99999")).status, 404);
  const updated = await call("PUT", `/datasets/${dataset.id}`, { ...input("과일2"), description: "설명" });
  assert.deepEqual([updated.status, updated.body.name, updated.body.description], [200, "과일2", "설명"]);
  assert.equal((await call("PUT", "/datasets/99999", input("없음"))).status, 404);
  const probe = await call("POST", "/datasets/probe", { model: "mock-6" });
  assert.equal(probe.status, 200);
  assert.deepEqual([probe.body.model, probe.body.dimensions], ["mock-6", 6]);
  assert.equal((await call("POST", "/datasets/probe", { model: "" })).body.model, "ai-default");
});

test("빌드 202 → 폴링 → ready, 시험 검색 200, 끝난 빌드 취소 409, 없는 빌드 404, 준비 안 된 검색 409", { skip: skipWithoutDatabase }, async () => {
  const dataset = (await call("POST", "/datasets", input("빌드용"))).body as Dataset;
  assert.equal((await call("POST", `/datasets/${dataset.id}/search`, { query: "사과" })).status, 409);
  const started = await call("POST", `/datasets/${dataset.id}/builds`, {});
  assert.equal(started.status, 202);
  let build = started.body as DatasetBuild;
  for (let tries = 0; tries < 200 && !["ready", "failed", "cancelled"].includes(build.status); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    build = (await call("GET", `/datasets/${dataset.id}/builds/${build.id}`)).body;
  }
  assert.equal(build.status, "ready", build.error ?? "");
  assert.deepEqual(build.counts, { documentsRead: 2, chunksMade: 3, vectorsStored: 3, vectorsCopied: 0, documentsSkipped: 0 });
  assert.equal((await call("GET", `/datasets/${dataset.id}/builds`)).body.length, 1);
  const search = await call("POST", `/datasets/${dataset.id}/search`, { query: "사과 문단", topK: 2 });
  assert.equal(search.status, 200);
  assert.deepEqual([search.body.buildId, search.body.model, search.body.dimensions, search.body.hits.length], [build.id, "mock-6", 6, 2]);
  assert.equal((await call("POST", `/datasets/${dataset.id}/search`, { query: "" })).status, 400);
  assert.equal((await call("POST", `/datasets/${dataset.id}/builds/${build.id}/cancel`)).status, 409);
  assert.equal((await call("POST", `/datasets/${dataset.id}/builds/99999/cancel`)).status, 404);
  assert.equal((await call("GET", `/datasets/${dataset.id}/builds/99999`)).status, 404);
  assert.equal((await call("POST", "/datasets/99999/builds", {})).status, 404);
  assert.equal((await call("GET", `/datasets/${dataset.id}`)).body.readiness, "ready");
});

test("삭제: 조사원이 참조하면 409 { usedBy }, 아니면 204 이고 빌드 테이블도 지운다", { skip: skipWithoutDatabase }, async () => {
  const dataset = (await call("POST", "/datasets", input("삭제용"))).body as Dataset;
  const build = (await call("POST", `/datasets/${dataset.id}/builds`, {})).body as DatasetBuild;
  for (let tries = 0; tries < 200; tries += 1) {
    if ((await call("GET", `/datasets/${dataset.id}/builds/${build.id}`)).body.status === "ready") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  await pool.query("insert into researchers (name, type, config) values ('삭제 막는 조사원', 'pgvector', $1)", [{ datasetId: dataset.id, topK: 3 }]);
  const blocked = await call("DELETE", `/datasets/${dataset.id}`);
  assert.equal(blocked.status, 409);
  assert.deepEqual(blocked.body.usedBy.map((item: { name: string }) => item.name), ["삭제 막는 조사원"]);
  await pool.query("delete from researchers where name = '삭제 막는 조사원'");
  assert.equal((await call("DELETE", `/datasets/${dataset.id}`)).status, 204);
  assert.equal((await pool.query("select to_regclass($1) as oid", [`ds_u${dataset.id}_b${build.id}`])).rows[0].oid, null);
  assert.equal((await call("GET", `/datasets/${dataset.id}`)).status, 404);
});
