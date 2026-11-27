import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkTextAsync, defaultChunkOptions } from "../chunk/index.js";
import { assertChunkInvariants, fakeCounter, randomProse, seeded } from "../testing/index.js";
import type { ChunkOptions, SemanticChunkResult, SentenceEmbedder } from "../types/index.js";
import { breakpoints, chunkSemantic, cosineDistance, percentile, semanticInputEstimate } from "./index.js";

/** 주제 낱말 수를 세는 모의 임베더(결정적). 호출 · 글 수를 기록한다. 키 없음, 수명 = 시험 하나. */
function topicEmbedder() {
  const log = { calls: 0, inputs: 0, batches: [] as number[] };
  const topics = [/apple|fruit|orchard|사과/gi, /rocket|orbit|launch|로켓/gi, /bread|flour|oven|빵/gi];
  const embed: SentenceEmbedder = async (texts) => {
    log.calls++;
    log.inputs += texts.length;
    log.batches.push(texts.length);
    return texts.map((text) => topics.map((pattern) => (text.match(pattern) ?? []).length + 0.01));
  };
  return { embed, log };
}

const fruit = ["Apple trees grow in the orchard.", "Fruit is picked in autumn.", "Each apple is washed.", "The orchard sells fruit."];
const space = ["The rocket is ready.", "Launch happens at dawn.", "The rocket reaches orbit.", "Orbit insertion took ten minutes."];
const bread = ["Bread needs flour.", "The oven is hot.", "Flour and water make bread.", "The oven bakes the loaf."];
const doc = [...fruit, ...space, ...bread].join(" ");
const options: ChunkOptions = { ...defaultChunkOptions, method: "semantic", maxTokens: 400, overlapTokens: 0, semantic: { breakpointPercentile: 80, windowSentences: 0 } };

test("의미 청킹: 주제가 바뀌는 문장 경계에서 나눈다(한도는 넉넉함)", async () => {
  const { embed } = topicEmbedder();
  const result = (await chunkTextAsync(doc, options, fakeCounter, embed)) as SemanticChunkResult;
  assert.deepEqual(result.chunks.map((chunk) => chunk.text), [fruit.join(" "), space.join(" "), bread.join(" ")]);
  assert.equal(result.semantic.units, 12);
  assert.equal(result.midSentenceCuts, 0);
  assertChunkInvariants(doc, options, fakeCounter, result);
});

test("의미 청킹: 같은 글은 한 번만 임베딩하고 요청은 batchSize 로 나눈다", async () => {
  const { embed, log } = topicEmbedder();
  const repeated = [...fruit, ...fruit, ...space].join(" ");
  const result = await chunkSemantic(repeated, options, fakeCounter, embed, { batchSize: 3 });
  assert.equal(result.semantic.units, 12);
  assert.equal(result.semantic.embedInputs, 8);
  assert.equal(result.semantic.embedCalls, 3);
  assert.deepEqual(log.batches, [3, 3, 2]);
});

test("의미 청킹: 결정적이다(같은 글 · 설정 · 임베딩이면 같은 청크)", async () => {
  const a = await chunkSemantic(doc, { ...options, semantic: { breakpointPercentile: 90, windowSentences: 1 } }, fakeCounter, topicEmbedder().embed);
  const b = await chunkSemantic(doc, { ...options, semantic: { breakpointPercentile: 90, windowSentences: 1 } }, fakeCounter, topicEmbedder().embed);
  assert.deepEqual(a, b);
});

test("의미 청킹: maxTokens 를 지키고, 넘치는 의미 구간은 거리가 큰 문장 경계에서 끊는다", async () => {
  const tight = { ...options, maxTokens: 20 };
  const result = await chunkSemantic(doc, tight, fakeCounter, topicEmbedder().embed);
  assert.ok(result.chunks.length > 3);
  assertChunkInvariants(doc, tight, fakeCounter, result);
  assert.equal(result.midSentenceCuts, 0);
});

test("의미 청킹: 문장 단위 겹침과 minTokens 를 지킨다", async () => {
  const overlapping = { ...options, maxTokens: 60, overlapTokens: 12, minTokens: 0 };
  const result = await chunkSemantic(doc, overlapping, fakeCounter, topicEmbedder().embed);
  assertChunkInvariants(doc, overlapping, fakeCounter, result);
  assert.ok(result.chunks.some((chunk, i) => i > 0 && chunk.start < result.chunks[i - 1].end), "some chunk overlaps");
  const merged = await chunkSemantic(doc, { ...options, maxTokens: 120, minTokens: 30 }, fakeCounter, topicEmbedder().embed);
  for (let i = 0; i < merged.chunks.length - 1; i++) assert.ok(merged.chunks[i].tokens >= 30 || fakeCounter.count(doc.slice(merged.chunks[i].start, merged.chunks[i + 1].end)) > 120);
});

test("의미 청킹: 문장 단위가 maxUnits 를 넘거나 3개 미만이면 임베딩 없이 recursive", async () => {
  const { embed, log } = topicEmbedder();
  const big = await chunkSemantic(doc, options, fakeCounter, embed, { maxUnits: 5 });
  assert.equal(big.semantic.fallback, "too-many-units");
  const small = await chunkSemantic("One sentence. Two sentence.", options, fakeCounter, embed);
  assert.equal(small.semantic.fallback, "too-few-units");
  assert.equal(log.calls, 0);
  assert.equal(semanticInputEstimate(doc, options, fakeCounter), 12);
  assert.equal(semanticInputEstimate(doc, options, fakeCounter, 5), 0);
});

test("의미 청킹: 취소 신호와 임베딩 실패를 그대로 던진다", async () => {
  const controller = new AbortController();
  const embed: SentenceEmbedder = async (texts) => {
    controller.abort(new Error("stop"));
    return texts.map(() => [1, 0]);
  };
  await assert.rejects(chunkSemantic(doc, options, fakeCounter, embed, { signal: controller.signal, batchSize: 4 }), /stop/);
  await assert.rejects(chunkSemantic(doc, options, fakeCounter, async () => Promise.reject(new Error("server down"))), /server down/);
  await assert.rejects(chunkSemantic(doc, options, fakeCounter, async (texts) => texts.slice(1).map(() => [1])), /vectors for/);
  await assert.rejects(chunkTextAsync(doc, options, fakeCounter), /needs an embedder/);
});

test("의미 청킹 속성: 무작위 산문(접힌 줄 포함) · 무작위 벡터에서 원문 보존 · 토큰 상한 · 문장 단위 · 겹침", async () => {
  const random = seeded(17);
  // 글 해시로 만든 결정적 무작위 벡터.
  const hashed: SentenceEmbedder = async (texts) =>
    texts.map((text) => {
      let h = 2166136261;
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
      const r = seeded((h >>> 0) % 2147483646 + 1);
      return Array.from({ length: 8 }, () => r.next(1000) - 500);
    });
  for (let seed = 1; seed <= 60; seed++) {
    const { text } = randomProse(seed, 4 + random.next(8), random.pick([0, 60]));
    const maxTokens = random.pick([24, 64, 200]);
    const opts: ChunkOptions = {
      ...defaultChunkOptions,
      method: "semantic",
      maxTokens,
      overlapTokens: random.pick([0, Math.floor(maxTokens / 4)]),
      minTokens: random.pick([0, 0, 5]),
      semantic: { breakpointPercentile: random.pick([50, 90, 99]), windowSentences: random.pick([0, 1, 3]) }
    };
    const result = await chunkSemantic(text, opts, fakeCounter, hashed);
    try {
      assertChunkInvariants(text, opts, fakeCounter, result);
    } catch (error) {
      throw new Error(`seed=${seed} ${JSON.stringify(opts)}: ${(error as Error).message}`);
    }
  }
});

test("거리 · 분위수 · 나눌 곳", () => {
  assert.equal(cosineDistance([1, 0], [1, 0]), 0);
  assert.equal(cosineDistance([1, 0], [0, 1]), 1);
  assert.equal(cosineDistance([0, 0], [1, 0]), 1);
  assert.equal(percentile([5, 1, 3, 2, 4], 80), 4);
  assert.equal(percentile([], 50), null);
  const { cuts, threshold } = breakpoints([0.1, 0.9, 0.2, 0.8], 75, [0]);
  assert.equal(threshold, 0.8);
  assert.deepEqual([...cuts].sort(), [0, 1, 3]);
});
