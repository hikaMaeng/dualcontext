import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chunkText, createHfCounter, defaultChunkOptions } from "chunking";
import type { HfClient } from "../../huggingface/index.js";
import { tokenCounter } from "../../tokens/counter/index.js";
import { CACHE_LIMIT, clearCounterCache, counterFor, isApproximate } from "./index.js";

/** 손으로 만든 작은 WordPiece tokenizer.json(모의 HF 서버가 돌려줄 파일). */
const wordPiece = {
  version: "1.0",
  added_tokens: [
    { id: 0, content: "[UNK]", single_word: false, lstrip: false, rstrip: false, normalized: false, special: true },
    { id: 1, content: "[CLS]", single_word: false, lstrip: false, rstrip: false, normalized: false, special: true },
    { id: 2, content: "[SEP]", single_word: false, lstrip: false, rstrip: false, normalized: false, special: true }
  ],
  normalizer: { type: "BertNormalizer", clean_text: true, handle_chinese_chars: true, strip_accents: null, lowercase: true },
  pre_tokenizer: { type: "BertPreTokenizer" },
  post_processor: {
    type: "TemplateProcessing",
    single: [{ SpecialToken: { id: "[CLS]", type_id: 0 } }, { Sequence: { id: "A", type_id: 0 } }, { SpecialToken: { id: "[SEP]", type_id: 0 } }],
    pair: [],
    special_tokens: { "[CLS]": { id: "[CLS]", ids: [1], tokens: ["[CLS]"] }, "[SEP]": { id: "[SEP]", ids: [2], tokens: ["[SEP]"] } }
  },
  decoder: { type: "WordPiece", prefix: "##", cleanup: true },
  model: { type: "WordPiece", unk_token: "[UNK]", continuing_subword_prefix: "##", max_input_chars_per_word: 100, vocab: { "[UNK]": 0, "[CLS]": 1, "[SEP]": 2, hello: 3, world: 4, data: 5, "##set": 6 } }
};

/** 모의 HF 클라이언트: modelJson 만 쓴다. 부른 (모델, 파일) 을 기록한다. */
function fakeHf(files: Record<string, unknown>, fail?: string) {
  const calls: string[] = [];
  const hf = {
    modelJson: async (model: string, file: string) => {
      calls.push(`${model}/${file}`);
      if (model === fail) throw new Error(`gated: ${model}`);
      return files[`${model}/${file}`] ?? null;
    }
  } as unknown as HfClient;
  return { hf, calls };
}

test("builtin 은 내장 Qwen3.5 BPE 카운터이고 HF 를 부르지 않는다", async () => {
  const { hf, calls } = fakeHf({});
  const counter = await counterFor(hf, { kind: "builtin" });
  assert.equal(counter, tokenCounter());
  assert.equal(counter.name, "qwen3.5");
  assert.deepEqual(calls, []);
});

test("huggingface: tokenizer.json 을 받아 세고, 같은 모델은 한 번만 받는다", async () => {
  clearCounterCache();
  const { hf, calls } = fakeHf({ "org/wp/tokenizer.json": wordPiece });
  const [a, b] = await Promise.all([counterFor(hf, { kind: "huggingface", model: "org/wp" }), counterFor(hf, { kind: "huggingface", model: " org/wp " })]);
  assert.equal(a, b);
  assert.equal(a.name, "huggingface:org/wp");
  assert.equal(a.count("Hello world dataset"), 4);
  assert.deepEqual(calls, ["org/wp/tokenizer.json", "org/wp/tokenizer_config.json"]);
});

test("huggingface: tokenizer.json 이 없거나 받기가 실패하면 오류이고, 실패는 캐시에 남지 않는다", async () => {
  clearCounterCache();
  const missing = fakeHf({});
  await assert.rejects(counterFor(missing.hf, { kind: "huggingface", model: "org/none" }), /tokenizer.json not found for org\/none/);
  await assert.rejects(counterFor(missing.hf, { kind: "huggingface", model: "org/none" }), /not found/);
  assert.equal(missing.calls.filter((call) => call === "org/none/tokenizer.json").length, 2);
  const gated = fakeHf({}, "org/gated");
  await assert.rejects(counterFor(gated.hf, { kind: "huggingface", model: "org/gated" }), /gated/);
  await assert.rejects(counterFor(gated.hf, { kind: "huggingface", model: "  " }), /needs a model id/);
});

test("huggingface: 캐시는 최근 사용 순으로 CACHE_LIMIT 개까지", async () => {
  clearCounterCache();
  const files = Object.fromEntries(Array.from({ length: CACHE_LIMIT + 1 }, (_, i) => [`m/${i}/tokenizer.json`, wordPiece]));
  const { hf, calls } = fakeHf(files);
  for (let i = 0; i < CACHE_LIMIT; i++) await counterFor(hf, { kind: "huggingface", model: `m/${i}` });
  await counterFor(hf, { kind: "huggingface", model: "m/0" }); // m/0 을 최근으로
  await counterFor(hf, { kind: "huggingface", model: `m/${CACHE_LIMIT}` }); // m/1 이 밀려난다
  const fetches = (model: string) => calls.filter((call) => call === `${model}/tokenizer.json`).length;
  await counterFor(hf, { kind: "huggingface", model: "m/0" });
  assert.equal(fetches("m/0"), 1);
  await counterFor(hf, { kind: "huggingface", model: "m/1" });
  assert.equal(fetches("m/1"), 2);
});

test("isApproximate: 임베딩 모델의 토크나이저가 아니면 근사치", () => {
  const cases: [Parameters<typeof isApproximate>[0], string, boolean][] = [
    [{ kind: "builtin" }, "", true],
    [{ kind: "builtin" }, "Qwen/Qwen3.5-Embedding-0.6B", false],
    [{ kind: "builtin" }, "qwen3_5-embed:latest", false],
    [{ kind: "builtin" }, "Qwen/Qwen3-Embedding-0.6B", true],
    [{ kind: "builtin" }, "BAAI/bge-m3", true],
    [{ kind: "huggingface", model: "BAAI/bge-m3" }, "BAAI/bge-m3", false],
    [{ kind: "huggingface", model: "BAAI/bge-m3" }, "bge-m3:latest", false],
    [{ kind: "huggingface", model: "BAAI/bge-m3" }, "other/bge-m3", true],
    [{ kind: "huggingface", model: "BAAI/bge-m3" }, "intfloat/multilingual-e5-large", true]
  ];
  for (const [tokenizer, model, expected] of cases) assert.equal(isApproximate(tokenizer, model), expected, `${JSON.stringify(tokenizer)} vs ${model}`);
});

/** 원본 Qwen3.5 tokenizer.json(외부 기준). 환경 변수 TOKENIZER_ORACLE_JSON, 없으면 허깅페이스 캐시. */
function qwenTokenizerJson(): string | null {
  if (process.env.TOKENIZER_ORACLE_JSON) return process.env.TOKENIZER_ORACLE_JSON;
  const snapshots = join(homedir(), ".cache/huggingface/hub/models--Qwen--Qwen3.5-0.8B/snapshots");
  if (!existsSync(snapshots)) return null;
  return readdirSync(snapshots).map((name) => join(snapshots, name, "tokenizer.json")).find((path) => existsSync(path)) ?? null;
}

test("내장 Qwen3.5 카운터와 HF tokenizer.json 카운터가 같은 청크를 만든다", { skip: qwenTokenizerJson() ? false : "Qwen tokenizer.json 이 없다" }, () => {
  const hfQwen = createHfCounter("huggingface:Qwen/Qwen3.5-0.8B", JSON.parse(readFileSync(qwenTokenizerJson() as string, "utf8")));
  const builtin = tokenCounter();
  const text = [
    "# 데이터 기반 조사원\n\n청킹은 토큰 수로 자른다. Chunking splits by tokens, not characters.",
    "```ts\nconst x = { a: [1, 2, 3] };\n```",
    "| 열 | 값 |\n| --- | --- |\n| 한글 | 😀 👍🏽 é |",
    "漢字かなカナ交じり文章。 ".repeat(30)
  ].join("\n\n");
  for (const sample of [text, ...text.split("\n")]) assert.equal(builtin.count(sample), hfQwen.count(sample), JSON.stringify(sample.slice(0, 60)));
  for (const method of ["token", "recursive", "markdown"] as const) {
    const options = { ...defaultChunkOptions, method, maxTokens: 48, overlapTokens: 8 };
    assert.deepEqual(chunkText(text, options, builtin).chunks, chunkText(text, options, hfQwen).chunks, method);
  }
});
