// 실제 모델(배포 서버의 AI 서버) 실행의 예산 기록 확인(읽기만 한다). 실행은 `POST /augment`(mode, size)로 미리 시작해 둔다.
// 사용: node test/20261125/budget/live-run.mjs <실행 번호> [배포 서버]
// 결과: test/20261125/budget/verify/live-run_<번호>.json
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";

const runId = Number(process.argv[2]);
const origin = process.argv[3] ?? "http://127.0.0.1:18081";
const require = createRequire(new URL("../../../packages/tokenizer/package.json", import.meta.url));
const { Tokenizer } = require("@huggingface/tokenizers");
const snapshots = `${homedir()}/.cache/huggingface/hub/models--Qwen--Qwen3.5-0.8B/snapshots`;
const oracle = new Tokenizer(JSON.parse(readFileSync(`${snapshots}/${readdirSync(snapshots)[0]}/tokenizer.json`, "utf8")), {});
const count = (text) => (text === "" ? 0 : oracle.encode(text, { add_special_tokens: false }).ids.length);
const api = async (path) => (await fetch(`${origin}/api/admin${path}`)).json();

const run = await api(`/runs/${runId}`);
const checks = [];
const check = (name, actual, expected) => checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const budget = run.budget;
const final = budget.fits.find((entry) => entry.kind === "final");
const cap = budget.size ? { small: 1500, medium: 4000, large: 12000 }[budget.size] : null;
const chat = run.usage.entries.filter((entry) => entry.kind === "chat");
const fitEntries = chat.filter((entry) => entry.stage === "fit");
const fitRequests = run.usage.requests.filter((request) => request.stage === "fit");
const original = budget.original ?? run.context;

check("실행 성공", [run.status, run.error], ["ok", null]);
check("크기 인자 기록", budget.size, "small");
check("최종 컨텍스트 ≤ 크기 상한(원본 토크나이저)", count(run.context) <= cap, true);
check("최종 컨텍스트 토큰 기록 = 원본 토크나이저", run.usage.context.tokens, count(run.context));
check("최종 맞춤 기록이 있다", Boolean(final), true);
if (final) {
  check("기록의 이후 = 원본 토크나이저로 센 값", final.after, count(run.context));
  check("기록의 이전 = 줄이기 전 글", final.before, count(original));
  check("줄였으면 원문이 기록에 있다", final.method === "as-is" || budget.original !== undefined, true);
  // 상한을 지켰다는 것만으로는 품질의 증거가 아니다(실행 #352 · #353 이 이 검사 없이 통과했다). 질의에 닿는 표기를 얼마나 남겼는가를 요구 문장(「중요한 명사나 수치를 잘 보존」)으로 직접 본다.
  check("질의에 닿는 표기를 80% 이상 남겼다(기록: 남긴 수 / 전체)", final.priority.total === 0 || final.priority.kept / final.priority.total >= 0.8, true);
  check("원문에 없는 새 수치가 없다", final.added, 0);
}
// 실제 서버가 보고한 값과 토크나이저 값의 차이(앞 보고: 입력 +10, 출력 +4 가 일정)
const deltas = fitRequests.filter((request) => request.source === "server").map((request) => ({ input: request.input - request.estimatedInput, output: request.output - request.estimatedOutput }));

mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
const failed = checks.filter((entry) => !entry.ok);
const summary = {
  at: new Date().toISOString(),
  origin,
  runId,
  durationMs: run.durationMs,
  window: budget.limits?.window ?? null,
  size: budget.size,
  original: { tokens: count(original), chars: original.length },
  final: { tokens: count(run.context), chars: run.context.length, method: final?.method ?? null, attempts: final?.attempts ?? 0, priority: final?.priority ?? null, added: final?.added ?? null, error: final?.error ?? null },
  fitRequests: fitRequests.map((request) => ({ ok: request.ok, input: request.input, output: request.output, reasoning: request.reasoning, estimatedInput: request.estimatedInput, estimatedOutput: request.estimatedOutput, ms: request.ms, source: request.source })),
  serverMinusTokenizer: deltas,
  chatTotals: { calls: chat.reduce((n, e) => n + e.calls, 0), input: chat.reduce((n, e) => n + e.input, 0), output: chat.reduce((n, e) => n + e.output, 0) },
  fitTotals: { calls: fitEntries.reduce((n, e) => n + e.calls, 0), input: fitEntries.reduce((n, e) => n + e.input, 0), output: fitEntries.reduce((n, e) => n + e.output, 0), ms: fitEntries.reduce((n, e) => n + e.ms, 0) },
  passed: checks.length - failed.length,
  failed: failed.length,
  checks
};
writeFileSync(new URL(`./verify/live-run_${runId}.json`, import.meta.url), JSON.stringify(summary, null, 2));
console.log(`checks ${checks.length - failed.length}/${checks.length}`);
for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual), "!=", JSON.stringify(entry.expected));
console.log(JSON.stringify({ original: summary.original, final: summary.final, fitTotals: summary.fitTotals, serverMinusTokenizer: deltas }));
process.exitCode = failed.length > 0 ? 1 : 0;
