// 문장 단위 보장 시험. 기준은 분할기가 아니라 생성기가 아는 실제 문장 시작(randomProse 의 starts)이다:
// 분할기의 경계 규칙이 틀려도(가짜 경계) 이 시험은 실패한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { skipSpace } from "../sentence/index.js";
import { fakeCounter, qwenHfCounter, randomProse, seeded } from "../testing/index.js";
import type { ChunkMethod, ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";
import { chunkText, defaultChunkOptions } from "./index.js";

/** 청크 시작 · 끝이 실제 문장 시작(또는 글 처음 · 끝)이거나, 그 위치를 품은 실제 문장이 홀로 한도를 넘는다. 위반 목록을 돌려준다. */
function sentenceViolations(text: string, starts: number[], result: ChunkResult, budget: number, counter: TokenCounter): string[] {
  const begin = skipSpace(text, 0, text.length);
  const set = new Set(starts);
  const bad: string[] = [];
  for (const chunk of result.chunks) {
    for (const p of [chunk.start, chunk.end]) {
      const q = skipSpace(text, p, text.length);
      if (q <= begin || q >= text.length || set.has(q)) continue;
      let k = starts.length - 1;
      while (k >= 0 && starts[k] > q) k--;
      const sentence = text.slice(starts[k], k + 1 < starts.length ? starts[k + 1] : text.length).trim();
      if (counter.count(sentence) > budget) continue;
      bad.push(`${q} in ${JSON.stringify(sentence.slice(0, 60))}`);
    }
  }
  return bad;
}

function runOracle(counter: TokenCounter, seeds: number) {
  const random = seeded(31);
  for (let seed = 1; seed <= seeds; seed++) {
    const fold = random.pick([0, 0, 48, 60, 80]);
    const { text, starts } = randomProse(seed, 6 + random.next(10), fold);
    for (const method of ["recursive", "markdown"] as ChunkMethod[]) {
      const maxTokens = random.pick([24, 48, 96, 200]);
      const options: ChunkOptions = { ...defaultChunkOptions, method, maxTokens, overlapTokens: random.pick([0, 8, Math.floor(maxTokens / 3)]), minTokens: random.pick([0, 0, 6]) };
      const result = chunkText(text, options, counter);
      const bad = sentenceViolations(text, starts, result, maxTokens, counter);
      assert.deepEqual(bad, [], `${counter.name} seed=${seed} fold=${fold} ${JSON.stringify(options)}`);
    }
  }
}

test("문장 단위(외부 기준): 무작위 한/영 산문 · PDF 처럼 접힌 줄에서 청크 경계는 실제 문장 시작이다(가짜 카운터)", () => {
  runOracle(fakeCounter, 200);
});

test("문장 단위(외부 기준): Qwen3.5 카운터", { skip: qwenHfCounter() ? false : "Qwen tokenizer.json 이 없다" }, () => {
  runOracle(qwenHfCounter() as TokenCounter, 40);
});

const prose = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} talks about vector search and chunk overlap.`).join(" ");

test("겹침: 앞 청크 끝의 온전한 문장들로 overlapTokens 이내, 문장 시작에서 시작한다", () => {
  const options = { ...defaultChunkOptions, maxTokens: 60, overlapTokens: 30 };
  const { chunks, noOverlapChunks } = chunkText(prose, options, fakeCounter);
  assert.ok(chunks.length > 3);
  assert.equal(noOverlapChunks, 0);
  for (let i = 1; i < chunks.length; i++) {
    const overlap = prose.slice(chunks[i].start, chunks[i - 1].end);
    assert.ok(overlap.startsWith("Sentence number"), overlap);
    assert.ok(overlap.endsWith("."), overlap);
    assert.ok(fakeCounter.count(overlap) <= 30);
  }
});

test("겹침: 마지막 문장이 overlapTokens 보다 크면 2배 이하일 때만 그 한 문장을 겹친다", () => {
  // 문장 하나 = 21토큰(가짜 카운터). overlapTokens 12 → 2배 24 이하라 한 문장, overlapTokens 6 → 2배 12 미만이라 겹침 없음.
  const one = fakeCounter.count("Sentence number 10 talks about vector search and chunk overlap.");
  assert.ok(one > 12 && one <= 24, `sentence has ${one} tokens`);
  const ten = chunkText(prose, { ...defaultChunkOptions, maxTokens: 80, overlapTokens: 12 }, fakeCounter);
  assert.equal(ten.noOverlapChunks, 0);
  for (let i = 1; i < ten.chunks.length; i++) {
    const overlap = prose.slice(ten.chunks[i].start, ten.chunks[i - 1].end);
    assert.equal(overlap.match(/Sentence number/g)?.length, 1, overlap);
  }
  const six = chunkText(prose, { ...defaultChunkOptions, maxTokens: 80, overlapTokens: 6 }, fakeCounter);
  assert.equal(six.noOverlapChunks, six.chunks.length - 1);
  for (let i = 1; i < six.chunks.length; i++) assert.ok(six.chunks[i].start >= six.chunks[i - 1].end);
});

test("홀로 한도를 넘는 문장만 자르고 그 수를 splitSentences · midSentenceCuts 로 알린다", () => {
  const long = `${"word ".repeat(300).trim()}.`;
  const text = `Short one. ${long} Short two.`;
  const result = chunkText(text, { ...defaultChunkOptions, maxTokens: 32, overlapTokens: 0 }, fakeCounter);
  assert.equal(result.splitSentences, 1);
  assert.ok(result.midSentenceCuts > 0);
  assert.equal(result.chunks[0].text.startsWith("Short one."), true);
  assert.ok(result.chunks.every((chunk) => chunk.tokens <= 32));
  const fine = chunkText("Short one. Short two. Short three.", { ...defaultChunkOptions, maxTokens: 8, overlapTokens: 0 }, fakeCounter);
  assert.deepEqual([fine.splitSentences, fine.midSentenceCuts], [0, 0]);
});

test("token 방식은 고정 창이라 문장 가운데에서 끊기고 그 수를 알린다(recursive 는 0)", () => {
  const options = { ...defaultChunkOptions, maxTokens: 40, overlapTokens: 0 };
  const token = chunkText(prose, { ...options, method: "token" }, fakeCounter);
  const recursive = chunkText(prose, options, fakeCounter);
  assert.ok(token.midSentenceCuts > 0);
  assert.equal(recursive.midSentenceCuts, 0);
});

test("접힌 줄(PDF 추출 글)은 경계가 아니다: 접힌 줄바꿈에서 청크가 끝나지 않는다", () => {
  const { text, starts } = randomProse(5, 20, 60);
  const old = text.split("\n").length;
  assert.ok(old > 20, "fold produced lines");
  const result = chunkText(text, { ...defaultChunkOptions, maxTokens: 64, overlapTokens: 16 }, fakeCounter);
  assert.deepEqual(sentenceViolations(text, starts, result, 64, fakeCounter), []);
});
