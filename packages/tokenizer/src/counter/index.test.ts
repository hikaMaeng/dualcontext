import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Tokenizer } from "@huggingface/tokenizers";
import { loadCounter } from "../asset/index.js";
import { buildMergeTable, countMerged } from "../bpe/index.js";
import { splitPieces } from "../pretokenize/index.js";

const counter = loadCounter();

/** 비교 대상(외부 기준)인 원본 tokenizer.json. 환경 변수 TOKENIZER_ORACLE_JSON, 없으면 Hugging Face 캐시. 둘 다 없으면 건너뛴다. */
function oraclePath(): string | null {
  if (process.env.TOKENIZER_ORACLE_JSON) return process.env.TOKENIZER_ORACLE_JSON;
  const snapshots = join(homedir(), ".cache/huggingface/hub/models--Qwen--Qwen3.5-0.8B/snapshots");
  if (!existsSync(snapshots)) return null;
  return readdirSync(snapshots).map((name) => join(snapshots, name, "tokenizer.json")).find((path) => existsSync(path)) ?? null;
}

const samples = [
  "", " ", "hello world", "Hello, World! I'm here — it's 2026.", "안녕하세요, 컨텍스트 시스템의 비용 관리 기능을 추가하려한다.",
  "const x = {a: [1, 2, 3]};\r\n\tif (x) { return `${x}`; }\n\n\n", "漢字かなカナ交じり文章。éè café", "👩‍👩‍👧‍👦 emoji 🚀🚀", "<|im_start|>user\n질문<|im_end|><think></think>",
  "   앞뒤 공백   \n   ", "a".repeat(5000), "가나다라마바사".repeat(700), "1234567890.5e-10 CVE-2026-12345", "\u0085﻿　 x", "I'LL We'Re ſ'ſ"
];

test("원본 토크나이저(@huggingface/tokenizers)와 토큰 수가 같다", { skip: oraclePath() ? false : "tokenizer.json 이 없다" }, () => {
  const oracle = new Tokenizer(JSON.parse(readFileSync(oraclePath() as string, "utf8")), {});
  const expected = (text: string) => (text === "" ? 0 : oracle.encode(text, { add_special_tokens: false }).ids.length);
  // 고정 씨앗의 의사 난수: 한글 · 영문 · 숫자 · 기호 · 공백 · 제어 문자를 섞은 글.
  let seed = 1;
  const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
  const alphabet = ["a", "e", "t", "S", " ", " ", " ", "\n", "\r", "\t", "'", "\"", ".", ",", "(", ")", "_", "-", "0", "7", "가", "나", "다", "을", "는", "한", "글", "é", "漢", "🚀", " ", "\u0085", "<", ">", "|"];
  const fuzz = Array.from({ length: 1500 }, () => Array.from({ length: random(60) }, () => alphabet[random(alphabet.length)]).join(""));
  const repository = ["../../../../README.md", "../../../../AGENTS.md", "../counter/index.ts", "../bpe/index.ts"].map((path) => readFileSync(new URL(path, import.meta.url), "utf8"));
  for (const text of [...samples, ...fuzz, ...repository]) assert.equal(counter.count(text), expected(text), JSON.stringify(text.slice(0, 120)));
});

test("조각은 글을 빠짐없이 덮는다", () => {
  for (const text of samples) assert.equal(splitPieces(text).join(""), text);
});

test("빈 글은 0, 특수 토큰은 하나", () => {
  assert.equal(counter.count(""), 0);
  assert.equal(counter.count("<|im_end|>"), 1);
});

test("병합은 순위가 낮은 짝부터 한다", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  assert.equal(countMerged(buildMergeTable(["b c", "a b"]), bytes("abc")), 2);
  assert.equal(countMerged(buildMergeTable(["a a"]), bytes("aaaaa")), 3);
  assert.equal(countMerged(buildMergeTable([]), bytes("abc")), 3);
});
