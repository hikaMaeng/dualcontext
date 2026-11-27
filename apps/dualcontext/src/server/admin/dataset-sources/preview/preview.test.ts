// 미리보기의 semantic 표본: 표본 상한만 임베딩하고, 출처 전체의 추가 임베딩을 추정하며, 임베딩 실패는 경고 + recursive 로 보여 준다.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { chunkVectorCache } from "../../../datasets/chunk-embedder/index.js";
import { tempVolume } from "../../../datasets/sources/testing/index.js";
import { uploadsRoot } from "../../../datasets/sources/upload/index.js";
import { mockModel } from "../../../datasets/testing/index.js";
import type { DatasetContext } from "../../../datasets/types.js";
import type { DatasetPreviewInput } from "../schema.js";
import { buildPreview, semanticSampleDocuments } from "./index.js";

const uploadId = "0123456789abcdef0123456789abcdef";
const sentences = (topic: string, n: number) => Array.from({ length: n }, (_, i) => `${topic} 문장 ${i} 은 이 주제를 설명한다.`).join(" ");

async function volumeWithFiles(count: number) {
  const v = await tempVolume();
  const dir = path.join(uploadsRoot(v.dataDir), uploadId);
  await mkdir(dir, { recursive: true });
  const files: string[] = [];
  for (let i = 0; i < count; i++) {
    const name = `doc${i}.txt`;
    await writeFile(path.join(dir, name), `${sentences("사과", 4)}\n\n${sentences("로켓", 4)}\n`);
    files.push(name);
  }
  return { ...v, files };
}

const request = (files: string[]): DatasetPreviewInput =>
  ({
    source: { kind: "upload", uploadId, files },
    chunking: { method: "semantic", maxTokens: 256, overlapTokens: 0, minTokens: 0, headingPrefix: true, stripFrontMatter: true, tokenizer: { kind: "builtin" }, semantic: { breakpointPercentile: 90, windowSentences: 1 } },
    embedding: { documentPrefix: "doc: ", inputLimit: null, model: "m" }
  }) as DatasetPreviewInput;

test("미리보기 semantic: 표본 앞 문서만 임베딩하고 출처 전체의 추가 임베딩을 추정한다", async () => {
  chunkVectorCache.clear();
  const v = await volumeWithFiles(5);
  try {
    const { model, calls } = mockModel({ defaultModel: "m", dims: { m: 8 } });
    const ctx = { ...v.ctx, model } as DatasetContext;
    const result = await buildPreview(ctx, request(v.files));
    assert.ok(result.semantic);
    assert.equal(result.semantic.sampledDocuments, semanticSampleDocuments);
    assert.equal(result.stats?.documents, semanticSampleDocuments);
    assert.equal(result.semantic.units, 8 * semanticSampleDocuments);
    // 5개 문서가 같은 글이라 둘째 문서부터는 캐시에서 꺼낸다.
    assert.equal(result.semantic.embedInputs, calls.texts.length);
    assert.ok(result.semantic.cachedInputs > 0);
    assert.ok(calls.texts.every((text) => text.startsWith("doc: ")));
    assert.equal(result.semantic.estimatedInputs, 8 * 5);
    assert.equal(result.semantic.estimatedCalls, 5);
    assert.equal(result.stats?.midSentenceCuts, 0);
    // 다시 미리보기하면 모두 캐시: 임베딩 서버를 부르지 않는다.
    const before = calls.requests;
    const again = await buildPreview(ctx, request(v.files));
    assert.equal(calls.requests, before);
    assert.equal(again.semantic?.embedInputs, 0);
  } finally {
    await v.done();
  }
});

test("미리보기 semantic: 임베딩이 실패하면 semantic-failed 경고와 recursive 표본", async () => {
  chunkVectorCache.clear();
  const v = await volumeWithFiles(2);
  try {
    const { model } = mockModel({ defaultModel: "m", dims: { m: 8 }, fail: () => true });
    const result = await buildPreview({ ...v.ctx, model } as DatasetContext, request(v.files));
    assert.ok(result.warnings.some((warning) => warning.code === "semantic-failed"));
    assert.equal(result.stats?.documents, 2);
    assert.ok(result.chunks.length > 0);
    assert.equal(result.semantic?.sampledDocuments, 0);
  } finally {
    await v.done();
  }
});

test("미리보기 recursive: 한도를 넘는 문장은 split-sentences 경고로 알린다", async () => {
  const v = await tempVolume();
  try {
    const dir = path.join(uploadsRoot(v.dataDir), uploadId);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "long.txt"), `짧다. ${"아주 긴 문장 ".repeat(200)}끝.`);
    const result = await buildPreview(v.ctx, { ...request(["long.txt"]), chunking: { ...request([]).chunking!, method: "recursive", maxTokens: 32 } } as DatasetPreviewInput);
    assert.equal(result.semantic, null);
    assert.equal(result.stats?.splitSentences, 1);
    assert.ok(result.warnings.some((warning) => warning.code === "split-sentences" && warning.detail === "1"));
  } finally {
    await v.done();
  }
});
