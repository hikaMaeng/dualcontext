import assert from "node:assert/strict";
import { test } from "node:test";
import { createLedger } from "../../tokens/ledger/index.js";
import { withUsage } from "../../tokens/scope/index.js";
import { mockModel } from "../testing/index.js";
import { chunkVectorCache, createSentenceEmbedder } from "./index.js";

test("문장 임베더: 문서 접두를 붙여 부르고, 같은 모델 · 접두 · 글은 캐시에서 꺼낸다", async () => {
  chunkVectorCache.clear();
  const { model, calls } = mockModel({ defaultModel: "m", dims: { m: 4 } });
  const first = createSentenceEmbedder(model, "m", "doc: ");
  const a = await first.embed(["가", "나"]);
  assert.deepEqual(calls.texts, ["doc: 가", "doc: 나"]);
  assert.deepEqual(first.stats, { sent: 2, cached: 0, calls: 1 });
  const second = createSentenceEmbedder(model, "m", "doc: ");
  const b = await second.embed(["나", "다", "가"]);
  assert.deepEqual(calls.texts.slice(2), ["doc: 다"]);
  assert.deepEqual(second.stats, { sent: 1, cached: 2, calls: 1 });
  // 캐시에서 꺼낸 벡터와 새로 받은 벡터는 같은 값(Float32 로 저장한 같은 표현)이다: 결정성.
  assert.deepEqual(b[2], a[0]);
  // 접두가 다르면 다른 키.
  await createSentenceEmbedder(model, "m", "other: ").embed(["가"]);
  assert.equal(calls.texts.at(-1), "other: 가");
});

test("문장 임베더: 장부에 dataset-build 단계 · dataset-chunking 노드로 적힌다", async () => {
  chunkVectorCache.clear();
  const { model } = mockModel({ defaultModel: "m", dims: { m: 4 } });
  const ledger = createLedger();
  await withUsage({ ledger, stage: "dataset-build" }, () => createSentenceEmbedder(model, "m", "").embed(["하나", "둘"]));
  const entries = ledger.snapshot().entries;
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.node, "dataset-chunking");
  assert.equal(entries[0]?.stage, "dataset-build");
  ledger.close();
});

test("문장 임베더: 오류와 취소를 그대로 던진다", async () => {
  chunkVectorCache.clear();
  const { model } = mockModel({ defaultModel: "m", dims: { m: 4 }, fail: () => true });
  await assert.rejects(createSentenceEmbedder(model, "m", "").embed(["x"]), /mock embedding failure/);
  const controller = new AbortController();
  controller.abort(new Error("stop"));
  await assert.rejects(createSentenceEmbedder(model, "m", "").embed(["x"], controller.signal), /stop/);
});
