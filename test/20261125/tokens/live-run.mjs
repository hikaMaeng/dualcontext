// 배포 서버에서 **실제 모델**로 실행 하나를 돌려 장부를 대조한다(실행 로그에 남는다).
// 사용: node test/20261125/tokens/live-run.mjs <이름> <classic|decompose|reevaluate> <질의>
// 결과: test/20261125/tokens/verify/live-run_<이름>.json
import { mkdirSync, writeFileSync } from "node:fs";
import { loadCounter } from "../../../packages/tokenizer/dist/index.js";

const base = `${process.env.TOKEN_BASE ?? "http://127.0.0.1:18081"}/api/admin`;
const [name, mode, query] = process.argv.slice(2);
const counter = loadCounter();
const json = async (path, init) => {
  const response = await fetch(base + path, { ...init, signal: AbortSignal.timeout(120_000) });
  const body = await response.json();
  if (!response.ok) throw new Error(`${response.status} ${JSON.stringify(body).slice(0, 400)}`);
  return body;
};
const ai = await json("/ai-server");
const plan = mode === "classic" ? undefined : { maxLevels: 1, maxItems: 2, reevaluate: { maxRounds: 0 } };
const started = Date.now();
const { runId } = await json("/augment", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query, mode, ...(plan ? { plan } : {}) }) });
console.log("runId", runId);
let run;
for (;;) {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  run = await json(`/runs/${runId}`).catch((error) => (console.log(String(error)), null));
  if (run && run.status !== "running") break;
  if (Date.now() - started > 3_300_000) throw new Error("55분 초과");
}
await new Promise((resolve) => setTimeout(resolve, 2000));
const usage = run.usage;
const calls = [];
for (const key of run.nodes) {
  const node = await json(`/runs/${runId}/nodes/${encodeURIComponent(key)}`);
  for (const field of ["calls", "prerequisitesCalls", "assessCalls", "synthesizeCalls"])
    for (const call of node[field] ?? []) {
      const tokens = call.tokens;
      calls.push({
        node: key, field, seq: call.seq, server: call.server, model: call.model, ms: call.ms, error: call.error, truncated: Boolean(call.truncated), tokens,
        ...(tokens ? { inputDiff: tokens.input - tokens.estimatedInput, outputDiff: tokens.output - tokens.estimatedOutput } : {}),
        // 잘리지 않은 프롬프트는 여기서도 다시 센다(서버 안 어림과 따로).
        ...(tokens && !call.truncated ? { recountDiff: tokens.input - counter.count(call.prompt) } : {})
      });
    }
}
const total = (list, key) => list.reduce((sum, entry) => sum + entry[key], 0);
const byKind = Object.fromEntries(["chat", "embedding"].map((kind) => {
  const entries = usage.entries.filter((entry) => entry.kind === kind);
  const requests = usage.requests.filter((request) => request.kind === kind);
  const keys = ["input", "output", "reasoning", "estimatedInput", "estimatedOutput"];
  return [kind, {
    ...Object.fromEntries(["calls", "failed", "measured", ...keys].map((key) => [key, total(entries, key)])),
    requestsMatchEntries: requests.length === total(entries, "calls") && keys.every((key) => total(requests, key) === total(entries, key)),
    servers: [...new Set(requests.map((request) => `${request.model} @ ${request.server}`))],
    sources: requests.reduce((count, request) => ((count[request.source] = (count[request.source] ?? 0) + 1), count), {}),
    // 서버가 보고한 요청의 (서버 값 − 어림) 분포.
    inputDiffs: [...new Set(requests.filter((request) => request.source === "server").map((request) => request.input - request.estimatedInput))],
    outputDiffs: [...new Set(requests.filter((request) => request.source === "server").map((request) => request.output - request.estimatedOutput))]
  }];
}));
const record = {
  at: new Date().toISOString(), runId, mode, query, override: plan ?? null, aiServer: ai, status: run.status, error: run.error, elapsedMs: Date.now() - started,
  tokenizer: usage.tokenizer, context: usage.context, contextRecount: counter.count(run.context ?? ""), droppedRequests: usage.droppedRequests,
  stages: [...new Set(usage.entries.map((entry) => `${entry.kind}:${entry.stage}`))], byKind, calls
};
mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
writeFileSync(new URL(`./verify/live-run_${name}.json`, import.meta.url), JSON.stringify(record, null, 2));
console.log(JSON.stringify({ status: record.status, error: record.error, elapsedMs: record.elapsedMs, context: record.context, contextRecount: record.contextRecount, byKind, calls: calls.length, withoutServer: calls.filter((call) => !call.server || !call.model).length }, null, 1));
