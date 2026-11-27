/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Dataset, DatasetPreviewResponse } from "dualcontext_domain/common";
import { datasetChunkingDefaults, datasetEmbeddingDefaults, datasetLimitDefaults } from "dualcontext_domain/common";
import {
  activeSource,
  adoptPreview,
  blankDraft,
  draftAfterSave,
  draftFromDataset,
  draftProblems,
  isDirty,
  previewRequest,
  toInput,
  readinessAfter,
  upsertDataset,
  withBuild,
  withKind,
  withSource,
  withTable
} from "./index";

const upload = { kind: "upload" as const, uploadId: "u1", files: ["a.csv"] };
const preview = (over: Partial<DatasetPreviewResponse>): DatasetPreviewResponse => ({
  tabular: true,
  columns: ["q", "a"],
  rows: [],
  files: [],
  totalFiles: null,
  totalRows: null,
  suggestedMapping: { title: "{q}", body: "{q}\n{a}", embedText: "", sourceId: "" },
  documents: [],
  chunks: [],
  stats: null,
  semantic: null,
  tokenizer: null,
  estimatedChunks: null,
  warnings: [],
  ...over
});
const dataset: Dataset = {
  id: 4,
  name: "법령",
  description: "",
  source: { kind: "folder", path: "workspace/p/docs", include: ["**/*.md"], exclude: [] },
  mapping: null,
  chunking: datasetChunkingDefaults,
  embedding: { ...datasetEmbeddingDefaults, model: "e5", dimensions: 768 },
  limits: datasetLimitDefaults,
  license: null,
  activeBuildId: null,
  previousBuildId: null,
  readiness: "empty",
  latestBuild: null,
  usedBy: [],
  createdAt: "",
  updatedAt: ""
};

test("새 초안은 출처가 없어 미리보기 · 저장 본문이 없다", () => {
  const draft = blankDraft();
  assert.equal(activeSource(draft), null);
  assert.equal(previewRequest(draft), null);
  assert.equal(toInput(draft), null);
});

test("blankDraft 는 도메인 기본값을 복사해 바꿔도 기본값이 오염되지 않는다", () => {
  const draft = blankDraft();
  draft.chunking.maxTokens = 1;
  assert.equal(datasetChunkingDefaults.maxTokens, 512);
});

test("출처를 채우면 미리보기 요청에 출처 · 청킹 · 접두 문구가 실린다", () => {
  const draft = withSource(blankDraft(), upload);
  const request = previewRequest(draft);
  assert.deepEqual(request?.source, upload);
  assert.equal(request?.mapping, undefined);
  assert.deepEqual(request?.chunking, datasetChunkingDefaults);
  assert.deepEqual(request?.embedding, { documentPrefix: "", inputLimit: null });
});

test("기존 테이블 출처는 청킹 표본을 요청하지 않고 차원을 DB 값으로 채운다", () => {
  const draft = withTable(withKind(blankDraft(), "table"), { table: "ds_legal", rows: 10, dimensions: 768, mrlDimensions: 256 });
  assert.equal(previewRequest(draft)?.chunking, undefined);
  assert.equal(draft.embedding.dimensions, 768);
  assert.equal(draft.embedding.mrlDimensions, 256);
});

test("표 형태 미리보기는 매핑이 없을 때만 자동 추정을 받고, 그 뒤에는 같은 초안을 돌려준다", () => {
  const draft = withSource(blankDraft(), upload);
  const adopted = adoptPreview(draft, preview({}));
  assert.equal(adopted.mapping?.body, "{q}\n{a}");
  assert.equal(adoptPreview(adopted, preview({})), adopted);
});

test("표 형태가 아닌 미리보기는 매핑을 없앤다", () => {
  const draft = { ...withSource(blankDraft(), upload), mapping: { title: "", body: "{q}", embedText: "", sourceId: "" } };
  assert.equal(adoptPreview(draft, preview({ tabular: false })).mapping, null);
  const plain = withSource(blankDraft(), upload);
  assert.equal(adoptPreview(plain, preview({ tabular: false })), plain);
});

test("출처의 정체가 바뀌면 매핑을 비우고, 탭을 바꿔도 다른 탭 입력은 남는다", () => {
  const mapped = { ...withSource(blankDraft(), upload), mapping: { title: "", body: "{q}", embedText: "", sourceId: "" } };
  assert.equal(withSource(mapped, { ...upload, files: ["a.csv", "b.csv"] }).mapping, null);
  const switched = withKind(mapped, "huggingface");
  assert.equal(switched.mapping, null);
  assert.deepEqual(switched.sources.upload, upload);
  assert.equal(activeSource(switched), null);
  assert.deepEqual(activeSource(withKind(switched, "upload")), upload);
});

test("저장 전 문제: 이름 · 출처 · 매핑 본문 · 청킹 · 임베딩", () => {
  assert.deepEqual(draftProblems(blankDraft(), null), ["name-required", "source-required", "embedding-model-required", "embedding-dimensions-required"]);
  const filled = { ...withSource(blankDraft(), upload), name: "a", embedding: { ...datasetEmbeddingDefaults, model: "m", dimensions: 768 } };
  assert.deepEqual(draftProblems(filled, false), []);
  assert.deepEqual(draftProblems(filled, true), ["mapping-body-required"]);
  const badChunks = { ...filled, chunking: { ...filled.chunking, maxTokens: 64, overlapTokens: 64, minTokens: 100 } };
  assert.deepEqual(draftProblems(badChunks, false), ["chunk-overlap-invalid", "chunk-min-invalid"]);
  const noneMethod = { ...filled, chunking: { ...filled.chunking, method: "none" as const, maxTokens: 64, overlapTokens: 64 } };
  assert.deepEqual(draftProblems(noneMethod, false), []);
  const semantic = { ...filled, chunking: { ...filled.chunking, method: "semantic" as const, semantic: { breakpointPercentile: 95, windowSentences: 1 } } };
  assert.deepEqual(draftProblems(semantic, false), []);
  assert.deepEqual(draftProblems({ ...semantic, chunking: { ...semantic.chunking, semantic: { breakpointPercentile: 100, windowSentences: 1 } } }, false), ["chunk-semantic-invalid"]);
  assert.deepEqual(draftProblems({ ...semantic, chunking: { ...semantic.chunking, semantic: { breakpointPercentile: 90, windowSentences: 4 } } }, false), ["chunk-semantic-invalid"]);
});

test("MRL: 원본이 2,000 을 넘으면 필요하고, 원본 · 2,000 을 넘을 수 없다", () => {
  const base = { ...withSource(blankDraft(), upload), name: "a" };
  const big = { ...base, embedding: { ...datasetEmbeddingDefaults, model: "m", dimensions: 4096 } };
  assert.deepEqual(draftProblems(big, false), ["mrl-required"]);
  assert.deepEqual(draftProblems({ ...big, embedding: { ...big.embedding, mrlDimensions: 2048 } }, false), ["mrl-too-large"]);
  assert.deepEqual(draftProblems({ ...big, embedding: { ...big.embedding, dimensions: 768, mrlDimensions: 1024 } }, false), ["mrl-too-large"]);
});

test("저장된 데이터셋을 읽은 초안은 고치기 전에는 dirty 가 아니다", () => {
  const draft = draftFromDataset(dataset);
  assert.equal(draft.kind, "folder");
  assert.deepEqual(activeSource(draft), dataset.source);
  assert.equal(isDirty(draft, dataset), false);
  assert.equal(isDirty({ ...draft, name: "새 이름" }, dataset), true);
  assert.equal(isDirty(blankDraft(), null), true);
});

test("저장 본문은 이름 · 설명 앞뒤 공백을 지운다", () => {
  const input = toInput({ ...withSource(blankDraft(), upload), name: "  a  ", description: " d " });
  assert.equal(input?.name, "a");
  assert.equal(input?.description, "d");
});

test("목록 갱신은 같은 id 를 바꾸고 이름 순을 지킨다", () => {
  const list = upsertDataset([{ ...dataset, id: 1, name: "나" }, { ...dataset, id: 2, name: "다" }], { ...dataset, id: 3, name: "가" });
  assert.deepEqual(list.map((item) => item.id), [3, 1, 2]);
  assert.deepEqual(upsertDataset(list, { ...dataset, id: 1, name: "라" }).map((item) => item.id), [3, 2, 1]);
});

const build = (status: "queued" | "embedding" | "ready" | "failed" | "cancelled", vectorsStored = 3) => ({
  id: 9,
  datasetId: 4,
  status,
  counts: { documentsRead: 0, chunksMade: 0, vectorsStored, vectorsCopied: 0, documentsSkipped: 0 },
  expectedDocuments: null,
  error: null,
  errorCode: null,
  usage: null,
  snapshot: { source: dataset.source, mapping: null, chunking: datasetChunkingDefaults, embedding: dataset.embedding, limits: datasetLimitDefaults, tokenizer: "qwen" },
  revision: null,
  table: null,
  createdAt: "",
  startedAt: null,
  finishedAt: null
});

test("빌드 상태에 따른 화면 준비 상태: 활성 빌드가 있으면 재빌드 중에도 ready", () => {
  assert.equal(readinessAfter(dataset, build("embedding")), "building");
  assert.equal(readinessAfter(dataset, build("ready")), "ready");
  assert.equal(readinessAfter(dataset, build("failed")), "failed");
  assert.equal(readinessAfter(dataset, build("cancelled")), "empty");
  assert.equal(readinessAfter({ ...dataset, activeBuildId: 3, readiness: "ready" }, build("failed")), "ready");
});

test("행 0개 빌드는 성공해도 empty(서버 readinessFrom 과 같은 규칙), 행 0개 활성 빌드만 있으면 재빌드 실패가 그대로 보인다", () => {
  assert.equal(readinessAfter(dataset, build("ready", 0)), "empty");
  assert.equal(readinessAfter({ ...dataset, activeBuildId: 3, readiness: "ready" }, build("ready", 0)), "empty");
  assert.equal(readinessAfter({ ...dataset, activeBuildId: 3, readiness: "empty" }, build("failed")), "failed");
  assert.equal(readinessAfter({ ...dataset, activeBuildId: 3, readiness: "empty" }, build("embedding")), "building");
});

test("목록에 빌드를 반영하면 그 데이터셋만 latestBuild · readiness 가 바뀐다", () => {
  const other = { ...dataset, id: 5 };
  const [first, second] = withBuild([dataset, other], build("queued"));
  assert.equal(first.latestBuild?.id, 9);
  assert.equal(first.readiness, "building");
  assert.equal(second, other);
});

test("저장 뒤 초안은 서버 값을 읽되 다른 출처 탭 입력은 남긴다", () => {
  const current = { ...withSource(blankDraft(), upload), kind: "folder" as const };
  const next = draftAfterSave(current, dataset);
  assert.equal(next.id, 4);
  assert.deepEqual(next.sources.upload, upload);
  assert.deepEqual(next.sources.folder, dataset.source);
});
