import assert from "node:assert/strict";
import test from "node:test";
import type { AugmentResult, PlanTrace } from "dualcontext_domain/common";
import { buildError, buildReply, coverageOf } from "./index.js";

const result = (context: string, researchers: string[] = ["A", "B", "A"]): AugmentResult => ({
  context,
  routing: { researchers: [], procedures: [] },
  researcherRouting: "embedding",
  pairs: researchers.map((researcher) => ({ researcher, procedure: null, materials: [] })) as never,
  writer: { mode: "batch", calls: 1 }
});
const trace = (stop: string, evaluation: unknown = null, rounds = 1): PlanTrace =>
  ({ mode: "reevaluate", items: [], levels: [], waves: [], steps: [], stop, ms: 1, rounds: Array.from({ length: rounds }, (_, i) => ({ round: i, evaluation: i === rounds - 1 ? evaluation : null })) }) as unknown as PlanTrace;

test("light: 고정 머리 한 줄 + next 줄 + 구분선 + 컨텍스트. 출처 수는 조사원 이름 중복 제거", () => {
  const text = buildReply({ effort: "light", result: result("본문"), plan: null, elapsedMs: 41_400 });
  assert.equal(text, "[dualcontext] effort=light coverage=ok sources=2 elapsed=41s\nnext: -\n---\n본문");
});

test("컨텍스트가 비면 coverage=none 과 재시도 금지 문구, 본문은 없다", () => {
  const text = buildReply({ effort: "high", result: result("  ", []), plan: trace("no-items"), elapsedMs: 1000 });
  assert.match(text, /coverage=none/);
  assert.match(text, /next: -\n/);
  assert.match(text, /Do not retry; answer from your own knowledge\.$/);
});

test("high 가 평가를 통과하면 ok, next 는 -", () => {
  const text = buildReply({ effort: "high", result: result("본문"), plan: trace("passed", { score: 90, pass: true, reason: "r", missing: [] }, 2), elapsedMs: 5000 });
  assert.match(text, /^\[dualcontext\] effort=high coverage=ok sources=2 reflections=2 elapsed=5s\nnext: -\n---\n본문$/);
});

test("high 가 통과 못 하고 멈추면 partial + next: effort=xhigh + 부족한 컨텍스트만(점수 · 이유 · 답변은 없다)", () => {
  const evaluation = { score: 40, pass: false, reason: "평가 이유 표식", missing: [{ name: "누락 항목", description: "설명\n줄바꿈" }] };
  const withAnswer = { ...trace("max-rounds", evaluation, 2), answer: "서버 답변 표식" } as unknown as PlanTrace;
  const text = buildReply({ effort: "high", result: result("본문"), plan: withAnswer, elapsedMs: 5000 });
  assert.match(text, /coverage=partial/);
  assert.match(text, /next: effort=xhigh\nmissing: 누락 항목 - 설명 줄바꿈\n---\n본문$/);
  for (const forbidden of ["평가 이유 표식", "서버 답변 표식", "score"]) assert.equal(text.includes(forbidden), false, forbidden);
});

test("xhigh 가 partial 이어도 next 는 -(올릴 단계가 없다). middle · light 는 평가가 없어 partial 이 없다", () => {
  const stopped = trace("max-rounds", { score: 10, pass: false, reason: "", missing: [] }, 4);
  assert.match(buildReply({ effort: "xhigh", result: result("본문"), plan: stopped, elapsedMs: 0 }), /coverage=partial[^\n]*\nnext: -/);
  assert.equal(coverageOf({ effort: "middle", result: result("본문"), plan: trace("mode-decompose") }), "ok");
  assert.equal(coverageOf({ effort: "light", result: result("본문"), plan: null }), "ok");
});

test("평가 실패로 멈춘 high 도 충분함을 확인하지 못했으므로 partial", () => {
  assert.equal(coverageOf({ effort: "high", result: result("본문"), plan: trace("evaluation-failed") }), "partial");
});

test("토큰 장부가 있으면 머리에 컨텍스트 크기와 만드느라 쓴 입력 · 출력 토큰이 붙고, 컨텍스트가 없으면 크기는 0", () => {
  const tally = { calls: 1, failed: 0, measured: 1, input: 100, output: 20, reasoning: 0, estimatedInput: 90, estimatedOutput: 18, ms: 1 };
  const usage = { tokenizer: "t", entries: [{ ...tally, node: "classic", stage: "writer" as const, kind: "chat" as const, server: "s", model: "m" }, { ...tally, node: "classic", stage: "split" as const, kind: "chat" as const, server: "s", model: "m" }, { ...tally, node: "classic", stage: "collect" as const, kind: "embedding" as const, server: "s", model: "e", input: 33, output: 0 }], requests: [], droppedRequests: 0, materials: [], contexts: {}, context: { tokens: 7, chars: 12 } };
  assert.match(buildReply({ effort: "light", result: result("본문"), plan: null, elapsedMs: 0, usage }), /elapsed=0s context_tokens=7 input_tokens=200 output_tokens=40 embedding_tokens=33\n/);
  assert.match(buildReply({ effort: "light", result: result(""), plan: null, elapsedMs: 0, usage }), /context_tokens=0 input_tokens=200/);
});

test("오류 한 줄", () => {
  assert.equal(buildError("라우팅\n실패"), "error: 라우팅 실패. next: effort=light, or answer without context.");
});

test("크기 인자가 있으면 머리에 size 가 붙고, 덜어냈거나 줄였을 때만 note 가 붙는다", () => {
  const fit = (method: string) => ({ limits: null, size: "small", caps: {}, fits: [{ node: "fit", kind: "final", cap: 1500, before: 9000, after: 1400, method, attempts: 1, keys: { total: 0, kept: 0 }, priority: { total: 0, kept: 0 }, added: 0 }], droppedFits: 0 }) as never;
  const base = { effort: "light" as const, result: result("본문"), plan: null, elapsedMs: 1000 };
  assert.equal(buildReply({ ...base, budget: { limits: null, size: null, caps: {}, fits: [], droppedFits: 0 } }), "[dualcontext] effort=light coverage=ok sources=2 elapsed=1s\nnext: -\n---\n본문");
  const cut = buildReply({ ...base, budget: fit("cut") });
  assert.match(cut, /^\[dualcontext\] effort=light coverage=ok sources=2 elapsed=1s size=small\nnext: -\nnote: trimmed to size=small; some paragraphs were left out/);
  assert.match(buildReply({ ...base, budget: fit("compressed") }), /note: condensed to size=small; wording is shortened, numbers and names were kept/);
  assert.doesNotMatch(buildReply({ ...base, budget: fit("as-is") }), /note:/);
});

test("크기 인자의 note 는 아이템 글의 맞춤(계획 모드)도 알리고, 크기 인자가 없는 실행의 맞춤은 알리지 않는다", () => {
  const report = (kind: string, method: string) => ({ node: "n", kind, cap: 10, before: 20, after: 9, method, attempts: 0, keys: { total: 0, kept: 0 }, priority: { total: 0, kept: 0 }, added: 0 });
  const record = (size: string | null) => ({ limits: null, size, caps: {}, fits: [report("output", "cut"), report("final", "as-is")], droppedFits: 0 }) as never;
  const base = { effort: "middle" as const, result: result("본문"), plan: null, elapsedMs: 1000 };
  assert.match(buildReply({ ...base, budget: record("large") }), /note: trimmed to size=large/);
  assert.doesNotMatch(buildReply({ ...base, budget: record(null) }), /note:/);
});
