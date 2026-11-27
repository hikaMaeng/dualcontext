// 실제 임베딩 서버로 의미 청킹 1회 측정(작은 표본). 주소 · 모델은 실행 중 인스턴스의 GET /api/admin/ai-server 에서 읽은 값을 인자로 받는다.
// 실행: node --import tsx semantic-live.mts <baseUrl> <model>
import { readFileSync } from "node:fs";
import { chunkSemantic, chunkText, defaultChunkOptions } from "file:///F:/dev/dualcontext/.claude/worktrees/dataset-routing/packages/chunking/src/index.ts";
import { parsePdf } from "file:///F:/dev/dualcontext/.claude/worktrees/dataset-routing/apps/dualcontext/src/server/datasets/parse/pdf/index.ts";
import { tokenCounter } from "file:///F:/dev/dualcontext/.claude/worktrees/dataset-routing/apps/dualcontext/src/server/tokens/counter/index.ts";

const [baseUrl, model] = process.argv.slice(2);
const counter = tokenCounter();
const root = "F:/dev/dualcontext/.claude/worktrees/dataset-routing";
const log = { calls: 0, inputs: 0, ms: 0 };
const embed = async (texts: string[]) => {
  const started = performance.now();
  const response = await fetch(`${baseUrl}/embeddings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, input: texts }) });
  if (!response.ok) throw new Error(`embedding ${response.status}: ${await response.text()}`);
  const json = (await response.json()) as { data: { index: number; embedding: number[] }[] };
  log.calls++;
  log.inputs += texts.length;
  log.ms += performance.now() - started;
  return json.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
};

async function pdfText(file: string) {
  const bytes = readFileSync(file);
  const source = { path: "x.pdf", size: bytes.length, format: null, stream: async function* () { yield new Uint8Array(bytes); }, slice: async () => new ArrayBuffer(0) };
  for await (const r of parsePdf(source as never)) if (r.kind === "document") return r.text;
  return "";
}

const samples = [
  { name: "docs/overview.md", text: readFileSync(`${root}/apps/dualcontext/docs/overview.md`, "utf8") },
  { name: "sample-chromium.pdf", text: await pdfText(`${root}/test/20261127/dataset-routing/acceptance/samples/out/sample-chromium.pdf`) }
];
const results = [];
for (const sample of samples) {
  const options = { ...defaultChunkOptions, method: "semantic" as const, maxTokens: 256, overlapTokens: 32, semantic: { breakpointPercentile: 90, windowSentences: 1 } };
  const before = { ...log };
  const started = performance.now();
  const first = await chunkSemantic(sample.text, options, counter, embed, { batchSize: 32 });
  const ms = performance.now() - started;
  const second = await chunkSemantic(sample.text, options, counter, embed, { batchSize: 32 });
  const recursive = chunkText(sample.text, { ...options, method: "recursive" }, counter);
  results.push({
    sample: sample.name,
    chars: sample.text.length,
    units: first.semantic.units,
    embedInputs: first.semantic.embedInputs,
    embedCalls: first.semantic.embedCalls,
    serverCallsFirstRun: log.calls - before.calls - second.semantic.embedCalls,
    totalMs: Math.round(ms),
    breakpoints: first.semantic.breakpoints,
    threshold: first.semantic.threshold,
    fallback: first.semantic.fallback,
    chunks: first.chunks.length,
    recursiveChunks: recursive.chunks.length,
    midSentenceCuts: first.midSentenceCuts,
    noOverlapChunks: first.noOverlapChunks,
    deterministic: JSON.stringify(first.chunks) === JSON.stringify(second.chunks),
    chunkTokens: first.chunks.map((c) => c.tokens)
  });
}
console.log(JSON.stringify({ baseUrl, model, embeddingServerMs: Math.round(log.ms), totalCalls: log.calls, totalInputs: log.inputs, results }, null, 1));
