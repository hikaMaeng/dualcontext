import assert from "node:assert/strict";
import { test } from "node:test";
import { frontMatterEnd } from "../markdown/sections.js";
import { assertChunkInvariants, fakeCounter, qwenHfCounter, randomMarkdown, seeded } from "../testing/index.js";
import type { ChunkMethod, ChunkOptions, TokenCounter } from "../types/index.js";
import { chunkOptionsProblem, chunkText, defaultChunkOptions } from "./index.js";

const methods: ChunkMethod[] = ["token", "recursive", "markdown", "none"];

/** 씨앗마다 옵션을 바꿔 가며(한도 · 겹침 · 최소 · 예약 · 접두 · front matter) 무작위 문서를 자르고 불변 조건을 본다. */
function runProperties(counter: TokenCounter, seeds: number, blocks: number) {
  const random = seeded(7);
  for (let seed = 1; seed <= seeds; seed++) {
    const input = randomMarkdown(seed, blocks);
    for (const method of methods) {
      const maxTokens = random.pick([16, 24, 48, 96, 200, 512]);
      const reservedTokens = random.pick([0, 0, 3]);
      const budget = maxTokens - reservedTokens;
      const options: ChunkOptions = {
        method,
        maxTokens,
        reservedTokens,
        overlapTokens: random.pick([0, Math.floor(budget / 8), Math.floor(budget / 3)]),
        minTokens: random.pick([0, 0, Math.floor(budget / 4)]),
        headingPrefix: random.next(2) === 0,
        stripFrontMatter: random.next(2) === 0
      };
      const result = chunkText(input, options, counter);
      const label = `${counter.name} seed=${seed} ${JSON.stringify(options)}`;
      try {
        assertChunkInvariants(input, options, counter, result, method === "markdown" && options.stripFrontMatter ? frontMatterEnd(input) : 0);
      } catch (error) {
        throw new Error(`${label}: ${(error as Error).message}`);
      }
      // 결정성: 같은 입력 · 옵션 · 카운터면 같은 결과(빌드 재개 기준).
      assert.deepEqual(chunkText(input, options, counter), result, label);
      if (method === "none") {
        assert.equal(result.chunks.length, 1);
        assert.equal(result.oversized, result.chunks[0].tokens + reservedTokens > maxTokens ? 1 : 0);
      }
    }
  }
}

test("속성: 가짜 카운터로 원문 보존 · 토큰 상한 · 겹침 · 문자 경계 · 펜스 · 표 행", () => {
  runProperties(fakeCounter, 160, 30);
});

test("속성: Qwen3.5 tokenizer.json 카운터(@huggingface/tokenizers)", { skip: qwenHfCounter() ? false : "Qwen tokenizer.json 이 없다" }, () => {
  runProperties(qwenHfCounter() as TokenCounter, 24, 24);
});

test("토큰 창: 겹침이 실제로 생기고 상한 이하다", () => {
  const input = randomMarkdown(3, 80);
  const options = { ...defaultChunkOptions, method: "token" as const, maxTokens: 64, overlapTokens: 16 };
  const { chunks } = chunkText(input, options, fakeCounter);
  assert.ok(chunks.length > 10);
  let overlapping = 0;
  for (let i = 1; i < chunks.length; i++) {
    if (chunks[i].start < chunks[i - 1].end) {
      overlapping++;
      const tokens = fakeCounter.count(input.slice(chunks[i].start, chunks[i - 1].end));
      assert.ok(tokens > 0 && tokens <= 16);
    }
  }
  assert.ok(overlapping >= chunks.length - 2, `overlapping ${overlapping} of ${chunks.length}`);
});

test("재귀: 겹침은 낱말 시작에서 시작하고 상한 이하다", () => {
  const input = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} talks about vector search and chunk overlap.`).join(" ");
  const { chunks } = chunkText(input, { ...defaultChunkOptions, maxTokens: 48, overlapTokens: 12 }, fakeCounter);
  let overlapping = 0;
  for (let i = 1; i < chunks.length; i++) {
    if (chunks[i].start >= chunks[i - 1].end) continue;
    overlapping++;
    assert.match(input[chunks[i].start - 1], /\s/);
  }
  assert.ok(overlapping > 0);
});

test("minTokens: 남은 작은 청크는 이웃과 합치면 한도를 넘는 경우뿐이다(재귀)", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const input = randomMarkdown(seed, 30);
    const options = { ...defaultChunkOptions, maxTokens: 64, overlapTokens: 0, minTokens: 20 };
    const { chunks } = chunkText(input, options, fakeCounter);
    chunks.forEach((chunk, i) => {
      if (chunk.tokens >= 20) return;
      const joined = (a: number, b: number) => fakeCounter.count(input.slice(chunks[a].start, chunks[b].end).trim());
      if (i + 1 < chunks.length) assert.ok(joined(i, i + 1) > 64, `seed ${seed}: chunk ${i} could merge forward`);
      if (i > 0) assert.ok(joined(i - 1, i) > 64, `seed ${seed}: chunk ${i} could merge backward`);
    });
  }
});

test("표 형태 행: 행 하나가 입력 하나이고 none 은 자르지 않고 oversized 로 알린다", () => {
  const rows = ["짧은 행", "긴 행 ".repeat(200)];
  const options = { ...defaultChunkOptions, method: "none" as const, maxTokens: 64 };
  const results = rows.map((row) => chunkText(row, options, fakeCounter));
  assert.deepEqual(results.map((result) => [result.chunks.length, result.oversized]), [[1, 0], [1, 1]]);
  assert.equal(results[1].chunks[0].text, rows[1].trim());
});

test("빈 글과 공백뿐인 글은 청크가 없다", () => {
  for (const method of methods) {
    for (const input of ["", "  \n\t\n"]) {
      assert.deepEqual(chunkText(input, { ...defaultChunkOptions, method }, fakeCounter), { chunks: [], oversized: 0, splitSentences: 0, midSentenceCuts: 0, noOverlapChunks: 0 });
    }
  }
});

test("chunkOptionsProblem: 성립하지 않는 옵션", () => {
  assert.equal(chunkOptionsProblem(defaultChunkOptions), null);
  assert.match(chunkOptionsProblem({ ...defaultChunkOptions, overlapTokens: 512 }) ?? "", /overlapTokens/);
  assert.match(chunkOptionsProblem({ ...defaultChunkOptions, reservedTokens: 400, overlapTokens: 112 }) ?? "", /overlapTokens/);
  assert.match(chunkOptionsProblem({ ...defaultChunkOptions, maxTokens: 10, reservedTokens: 5 }) ?? "", /at least 8/);
  assert.match(chunkOptionsProblem({ ...defaultChunkOptions, minTokens: 600 }) ?? "", /minTokens/);
  assert.match(chunkOptionsProblem({ ...defaultChunkOptions, maxTokens: 1.5 }) ?? "", /maxTokens/);
  assert.match(chunkOptionsProblem({ ...defaultChunkOptions, method: "words" as ChunkMethod }) ?? "", /method/);
  assert.equal(chunkOptionsProblem({ ...defaultChunkOptions, method: "none", overlapTokens: 9999 }), null);
  assert.throws(() => chunkText("x", { ...defaultChunkOptions, overlapTokens: 512 }, fakeCounter), /invalid chunk options/);
});
