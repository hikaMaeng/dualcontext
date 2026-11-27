/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatasetBuild } from "dualcontext_domain/common";
import { datasetChunkingDefaults, datasetEmbeddingDefaults, datasetLimitDefaults } from "dualcontext_domain/common";
import { buildProgress, canCancel, isActiveBuild, percent, pollDelay, scoreText, supportsResync } from "./index";

const build = (over: Partial<DatasetBuild>): DatasetBuild => ({
  id: 1,
  datasetId: 1,
  status: "queued",
  counts: { documentsRead: 0, chunksMade: 0, vectorsStored: 0, vectorsCopied: 0, documentsSkipped: 0 },
  expectedDocuments: null,
  error: null,
  errorCode: null,
  usage: null,
  snapshot: { source: { kind: "table", table: "t" }, mapping: null, chunking: datasetChunkingDefaults, embedding: datasetEmbeddingDefaults, limits: datasetLimitDefaults, tokenizer: "qwen" },
  revision: null,
  table: null,
  createdAt: "",
  startedAt: null,
  finishedAt: null,
  ...over
});

test("진행 중(대기 포함)일 때만 폴링 · 취소한다", () => {
  for (const status of ["queued", "fetching", "parsing", "chunking", "embedding", "indexing"] as const) {
    assert.equal(isActiveBuild(build({ status })), true, status);
    assert.equal(pollDelay(build({ status })), 1500);
    assert.equal(canCancel(build({ status })), true);
  }
  for (const status of ["ready", "failed", "cancelled"] as const) {
    assert.equal(pollDelay(build({ status })), null, status);
    assert.equal(canCancel(build({ status })), false);
  }
  assert.equal(pollDelay(null), null);
});

test("진행률: 파싱은 읽은 문서 / 예상 문서, 임베딩은 저장한 벡터 / 만든 청크", () => {
  const counts = { documentsRead: 60, chunksMade: 250, vectorsStored: 100, vectorsCopied: 0, documentsSkipped: 0 };
  assert.equal(percent(buildProgress(build({ status: "parsing", counts, expectedDocuments: 100 }))), 26);
  assert.equal(percent(buildProgress(build({ status: "embedding", counts }))), 62);
  assert.equal(buildProgress(build({ status: "ready" })), 1);
});

test("진행률: 예상 문서 수를 알면 embedding 은 읽은 문서 비율로 0.4~0.95, chunking → embedding 으로 넘어가도 줄지 않는다", () => {
  const at = (documentsRead: number, status: "chunking" | "embedding") =>
    buildProgress(build({ status, expectedDocuments: 100, counts: { documentsRead, chunksMade: 500, vectorsStored: 480, vectorsCopied: 0, documentsSkipped: 0 } })) as number;
  assert.equal(at(10, "embedding"), 0.4);
  assert.equal(percent(at(50, "embedding")), 50);
  assert.equal(at(100, "embedding"), 0.95);
  for (const read of [0, 10, 30, 60, 100]) assert.ok(at(read, "embedding") >= at(read, "chunking"), `읽은 문서 ${read}`);
});

test("진행률: 비율을 셀 수 없거나 끝나지 않고 멈춘 빌드는 값이 없다", () => {
  assert.equal(buildProgress(build({ status: "parsing", expectedDocuments: null })), null);
  assert.equal(buildProgress(build({ status: "embedding" })), null);
  assert.equal(buildProgress(build({ status: "failed" })), null);
  assert.equal(buildProgress(build({ status: "queued" })), null);
  assert.equal(buildProgress(null), null);
});

test("진행률은 개수가 예상을 넘어도 단계 구간을 벗어나지 않는다", () => {
  const counts = { documentsRead: 500, chunksMade: 0, vectorsStored: 0, vectorsCopied: 0, documentsSkipped: 0 };
  assert.equal(buildProgress(build({ status: "chunking", counts, expectedDocuments: 100 })), 0.4);
});

test("다시 동기화는 폴더 · Hugging Face 만", () => {
  assert.equal(supportsResync("folder"), true);
  assert.equal(supportsResync("huggingface"), true);
  assert.equal(supportsResync("upload"), false);
  assert.equal(supportsResync("table"), false);
});

test("시험 검색 점수는 소수 셋째 자리", () => {
  assert.equal(scoreText(0.81234), "0.812");
  assert.equal(scoreText(null), null);
});
