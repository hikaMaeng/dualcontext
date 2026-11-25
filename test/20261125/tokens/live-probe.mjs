// 실제 AI 서버의 usage 와 토크나이저(packages/tokenizer)를 프롬프트별로 대조한다. 서버에는 짧은 요청을 보낸다.
// 사용: node test/20261125/tokens/live-probe.mjs [서버=http://127.0.0.1:18180/v1]
// 결과: test/20261125/tokens/verify/live-probe.json
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadCounter } from "../../../packages/tokenizer/dist/index.js";

const base = process.argv[2] ?? "http://127.0.0.1:18180/v1";
const chatModel = "qwen36-35b";
const embeddingModel = "embeddinggemma2:mp";
const counter = loadCounter();
const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

const ask = "\n\n위 글을 읽었으면 다른 말 없이 OK 라고만 답해.";
const prompts = {
  "짧은 한글": "OK 라고만 답해.",
  "짧은 영문": "Reply with just OK.",
  "한글 문서": read("apps/dualcontext/docs/token-usage.md") + ask,
  "영문 위주": "The quick brown fox jumps over the lazy dog. I'm sure it's fine, isn't it? ".repeat(40) + ask,
  "TypeScript": read("apps/dualcontext/src/server/model/index.ts") + ask,
  "JSON · 숫자": JSON.stringify(Array.from({ length: 150 }, (_, i) => ({ id: i, price: i * 1234.567, code: `CVE-2026-${10000 + i}` }))) + ask,
  "기호 · 이모지 · 한자": "漢字かなカナ éè café 👩‍👩‍👧‍👦 🚀 → ≠ ※ ㈜ …\t\r\n\n\n   끝   ".repeat(30) + ask,
  "긴 한글": read("apps/dualcontext/docs/constraints.md") + ask
};

async function chat(prompt) {
  const started = Date.now();
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: chatModel, temperature: 0, stream: true, stream_options: { include_usage: true }, messages: [{ role: "user", content: prompt }] }),
    signal: AbortSignal.timeout(600_000)
  });
  if (!response.ok) return { status: response.status, error: (await response.text()).slice(0, 300) };
  const text = await response.text();
  let content = "";
  let reasoning = "";
  let usage = null;
  let usageChunks = 0;
  const deltaKeys = new Set();
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
    const chunk = JSON.parse(line.slice(5));
    if (chunk.usage) (usage = chunk.usage), (usageChunks += 1);
    const delta = chunk.choices?.[0]?.delta ?? {};
    for (const key of Object.keys(delta)) deltaKeys.add(key);
    content += delta.content ?? "";
    reasoning += delta.reasoning_content ?? "";
  }
  return { status: 200, ms: Date.now() - started, usage, usageChunks, deltaKeys: [...deltaKeys], content: counter.count(content), reasoning: counter.count(reasoning), contentText: content.slice(0, 80), reasoningText: reasoning.slice(0, 80) };
}

const rows = [];
for (const [name, prompt] of Object.entries(prompts)) {
  const result = await chat(prompt);
  const local = counter.count(prompt);
  const row = { name, chars: prompt.length, localInput: local, ...result };
  if (result.usage) {
    row.inputDiff = result.usage.prompt_tokens - local;
    row.outputDiff = result.usage.completion_tokens - (result.content + result.reasoning);
  }
  rows.push(row);
  console.log(JSON.stringify({ name, status: result.status, local, server: result.usage?.prompt_tokens, inputDiff: row.inputDiff, out: result.usage?.completion_tokens, localContent: result.content, localReasoning: result.reasoning, outputDiff: row.outputDiff, ms: result.ms, error: result.error }));
}

const embeddings = [];
for (const [name, input] of [["짧은 한글", ["장비 보증 기간"]], ["짧은 영문", ["warranty period of the device"]], ["두 건", ["장비 보증 기간", "warranty period of the device"]], ["긴 한글", [prompts["한글 문서"].slice(0, 1500)]], ["TypeScript", [prompts["TypeScript"].slice(0, 1500)]]]) {
  const response = await fetch(`${base}/embeddings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: embeddingModel, input }), signal: AbortSignal.timeout(120_000) });
  const json = await response.json().catch(() => ({}));
  const row = { name, status: response.status, texts: input.length, localInput: input.reduce((sum, text) => sum + counter.count(text), 0), usage: json.usage ?? null, dimensions: json.data?.[0]?.embedding?.length ?? null };
  embeddings.push(row);
  console.log(JSON.stringify(row));
}

mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
writeFileSync(new URL("./verify/live-probe.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), base, chatModel, embeddingModel, tokenizer: counter.name, chat: rows, embeddings }, null, 2));
console.log("usage sample", JSON.stringify(rows[0].usage), rows[0].deltaKeys, JSON.stringify(rows[0].contentText), JSON.stringify(rows[0].reasoningText));
