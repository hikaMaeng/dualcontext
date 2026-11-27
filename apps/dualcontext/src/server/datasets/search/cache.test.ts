import assert from "node:assert/strict";
import test from "node:test";
import type pg from "pg";
import { datasetEmbeddingDefaults, type DatasetEmbedding } from "dualcontext_domain/common";
import { mockModel } from "../testing/index.js";
import { createQueryVectorCache, datasetQueryVector } from "./index.js";

// 같은 실행 안의 질의 벡터 공유(DB 없음: 활성 빌드 조회는 가짜 pool 이 돌려준다).
const embedding = (over: Partial<DatasetEmbedding>): DatasetEmbedding => ({ ...datasetEmbeddingDefaults, model: "mock-4", dimensions: 4, ...over });

/** 데이터셋 id → 활성 빌드 스냅샷의 임베딩 설정을 돌려주는 가짜 pool. */
const fakePool = (byDataset: Record<number, DatasetEmbedding>) =>
  ({
    query: async (_sql: string, values: [number]) => {
      const found = byDataset[values[0]];
      return { rows: found ? [{ id: values[0] * 10, table_name: `ds_u${values[0]}_b${values[0] * 10}`, embedding: found }] : [] };
    }
  }) as unknown as pg.Pool;

test("같은 모델 · 질의 접두 · 질의면 데이터셋이 달라도 한 번만 임베딩하고, 동시에 물어도 진행 중인 것을 함께 기다린다", async () => {
  const { model, calls } = mockModel({ defaultModel: "ai-default", dims: { "mock-4": 4, "other-4": 4, "ai-default": 4 }, delayMs: 20 });
  const pool = fakePool({ 1: embedding({}), 2: embedding({}), 3: embedding({ queryPrefix: "query: " }), 4: embedding({ model: "other-4" }), 5: embedding({ model: "" }), 6: embedding({ model: "ai-default" }) });
  const cache = createQueryVectorCache();
  const [a, b] = await Promise.all([datasetQueryVector({ pool, model }, 1, "질의", cache), datasetQueryVector({ pool, model }, 2, "질의", cache)]);
  assert.deepEqual(a, b);
  assert.equal(calls.requests, 1);
  // 접두 · 모델 · 질의가 다르면 따로 임베딩한다.
  await datasetQueryVector({ pool, model }, 3, "질의", cache);
  await datasetQueryVector({ pool, model }, 4, "질의", cache);
  await datasetQueryVector({ pool, model }, 1, "다른 질의", cache);
  assert.equal(calls.requests, 4);
  // 빈 모델(AI 서버 설정 모델)과 그 모델 이름을 적은 데이터셋은 같은 모델이라 나눈다.
  await datasetQueryVector({ pool, model }, 5, "질의", cache);
  await datasetQueryVector({ pool, model }, 6, "질의", cache);
  assert.equal(calls.requests, 5);
  assert.equal(cache.size(), 5);
  // 캐시가 없으면(시험 · 단독 호출) 조사원마다 임베딩한다.
  await datasetQueryVector({ pool, model }, 1, "질의");
  assert.equal(calls.requests, 6);
});

test("상한을 넘으면 더 기억하지 않고, 실패한 임베딩은 지워 다음 호출이 다시 시도한다", async () => {
  let failing = true;
  const { model, calls } = mockModel({ defaultModel: "ai-default", dims: { "mock-4": 4 }, fail: () => failing });
  const pool = fakePool({ 1: embedding({}) });
  const cache = createQueryVectorCache(2);
  await assert.rejects(datasetQueryVector({ pool, model }, 1, "q", cache), /mock embedding failure/);
  assert.equal(cache.size(), 0);
  failing = false;
  await datasetQueryVector({ pool, model }, 1, "q", cache);
  await datasetQueryVector({ pool, model }, 1, "q2", cache);
  await datasetQueryVector({ pool, model }, 1, "q3", cache);
  assert.equal(cache.size(), 2);
  await datasetQueryVector({ pool, model }, 1, "q3", cache);
  assert.equal(calls.requests, 4);
});
