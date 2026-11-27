import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chunkText, defaultChunkOptions } from "../../chunk/index.js";
import { assertChunkInvariants, qwenHfCounter } from "../../testing/index.js";
import type { TokenCounter } from "../../types/index.js";
import { createHfCounter } from "./index.js";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./${name}.fixture.json`, import.meta.url), "utf8")) as unknown;

test("WordPiece: BERT 규칙대로 세고 [CLS] · [SEP] 는 더하지 않는다", () => {
  const counter = createHfCounter("fixture/wordpiece", fixture("wordpiece"));
  assert.equal(counter.name, "fixture/wordpiece");
  // 손으로 따진 기대값: 소문자화 · 구두점 분리 · 가장 긴 접두 우선(##) · 모르는 낱말은 [UNK] 하나 · 한자는 글자마다 분리.
  const expected: [string, number][] = [["", 0], ["  ", 0], ["Hello, world!", 4], ["unhappiness", 3], ["dataset xyz", 3], ["漢字", 2], ["hellohello", 1]];
  for (const [text, tokens] of expected) assert.equal(counter.count(text), tokens, text);
});

test("Unigram(Metaspace): 비터비 분할로 센다", () => {
  const counter = createHfCounter("fixture/unigram", fixture("unigram"));
  assert.equal(counter.count("hello world"), 2);
  assert.equal(counter.count("hellohello"), 4);
});

test("WordPiece 카운터로도 청킹 불변 조건이 성립한다", () => {
  const counter = createHfCounter("fixture/wordpiece", fixture("wordpiece"));
  const input = Array.from({ length: 300 }, (_, i) => (i % 7 === 0 ? "\n\n" : "") + ["hello", "world,", "unhappiness", "dataset", "xyz!"][i % 5]).join(" ");
  for (const method of ["token", "recursive", "markdown"] as const) {
    const options = { ...defaultChunkOptions, method, maxTokens: 24, overlapTokens: 6 };
    assertChunkInvariants(input, options, counter, chunkText(input, options, counter));
  }
});

test("모양이 틀린 tokenizer.json 은 만들 때 던진다", () => {
  assert.throws(() => createHfCounter("bad", { version: "1.0" }), /no model section/);
  assert.throws(() => createHfCounter("bad", null), /no model section/);
});

test("Qwen3.5 tokenizer.json(BPE): 특수 토큰 문자열은 한 토큰, 빈 글은 0", { skip: qwenHfCounter() ? false : "Qwen tokenizer.json 이 없다" }, () => {
  const counter = qwenHfCounter() as TokenCounter;
  assert.equal(counter.count(""), 0);
  assert.equal(counter.count("<|im_end|>"), 1);
  assert.ok(counter.count("안녕하세요, 컨텍스트 시스템") > 3);
});
