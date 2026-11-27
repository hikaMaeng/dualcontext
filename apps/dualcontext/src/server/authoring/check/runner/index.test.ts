import assert from "node:assert/strict";
import test from "node:test";
import { retainedChecksPerResearcher, type Material, type Researcher, type ResearcherDraft, type RoutingCheck, type StageConfig } from "dualcontext_domain/common";
import type { Deps } from "../../../augment/index.js";
import type { ModelClient } from "../../../model/index.js";
import { defaultRouterConfig } from "../../../routing/config/index.js";
import type { Routing } from "../../../routing/groups/index.js";
import { CheckQueueFull, createCheckRunner, defaultCheckPorts, maxQueuedChecks, type CheckPorts } from "../index.js";

const vocab = ["날씨", "법", "판례", "요리"];
const vectorOf = (text: string) => [...vocab.map((word) => (text.includes(word) ? 1 : 0)), 0.2];
const researcher = (id: number, name: string, description: string): Researcher => ({ id, name, description, keywords: [], enabled: true, type: "folder", config: {}, procedureIds: [], defaultProcedureId: null, groupId: 1, router: null, routing: null });

type CheckRow = { id: number; researcher_id: number | null; status: string; progress_done: number; progress_total: number; snapshot: unknown; result: unknown; error: string | null; created_at: Date; finished_at: Date | null };

/** routing_checks 를 메모리로 흉내 내는 가짜 DB. 조사원 목록은 saved 를 돌려준다(바꿔 가며 「오래됨」을 본다). */
function fakeDeps(state: { saved: Researcher[]; chat: (prompt: string, call: number) => string; embedModel?: string }, checks: CheckRow[] = []) {
  let chatCalls = 0;
  const bound: { runKey: string }[] = [];
  const model = {
    settings: async () => ({ embedding: { model: state.embedModel ?? "e1", baseUrl: "", apiKey: "" }, chat: { model: "c1", baseUrl: "", apiKey: "" } }),
    embed: async (texts: string[]) => texts.map(vectorOf),
    chat: async (prompt: string) => state.chat(prompt, chatCalls++),
    forRun(binding: { runKey: string; signal: AbortSignal }) {
      bound.push(binding);
      return {
        ...model,
        chat: async (prompt: string) => {
          if (binding.signal.aborted) throw new Error("aborted");
          await new Promise((resolve) => setTimeout(resolve, 5));
          return state.chat(prompt, chatCalls++);
        }
      };
    }
  } as unknown as ModelClient;
  const pool = {
    query: async (text: string, values: unknown[] = []) => {
      if (/from researchers r/.test(text)) return { rows: state.saved };
      if (/^insert into routing_checks/.test(text)) {
        const row: CheckRow = { id: checks.length + 1, researcher_id: values[0] as number | null, status: "queued", progress_done: 0, progress_total: values[1] as number, snapshot: JSON.parse(values[2] as string), result: null, error: null, created_at: new Date(), finished_at: null };
        checks.push(row);
        return { rows: [row] };
      }
      if (/^update routing_checks set status = 'running'/.test(text)) {
        const row = checks.find((entry) => entry.id === values[0] && entry.status === "queued");
        if (row) row.status = "running";
        return { rows: [] };
      }
      if (/^update routing_checks set progress_done/.test(text)) {
        const row = checks.find((entry) => entry.id === values[0]);
        if (row) row.progress_done = values[1] as number;
        return { rows: [] };
      }
      if (/^update routing_checks set status = \$2/.test(text)) {
        const row = checks.find((entry) => entry.id === values[0] && (entry.status === "queued" || entry.status === "running"));
        if (row) Object.assign(row, { status: values[1], result: values[2] === null ? null : JSON.parse(values[2] as string), error: values[3], finished_at: new Date() });
        return { rows: [] };
      }
      if (/error = 'interrupted'/.test(text)) {
        for (const row of checks) if (row.status === "queued" || row.status === "running") Object.assign(row, { status: "failed", error: "interrupted", finished_at: new Date() });
        return { rows: [] };
      }
      if (/row_number\(\) over \(partition by researcher_id/.test(text)) {
        const keep = new Set<number>();
        const byResearcher = new Map<number | null, CheckRow[]>();
        for (const row of checks) byResearcher.set(row.researcher_id, [...(byResearcher.get(row.researcher_id) ?? []), row]);
        for (const rows of byResearcher.values()) for (const row of [...rows].sort((a, b) => b.id - a.id).slice(0, values[0] as number)) keep.add(row.id);
        for (let index = checks.length - 1; index >= 0; index -= 1) if (!keep.has(checks[index].id) && !["queued", "running"].includes(checks[index].status)) checks.splice(index, 1);
        return { rows: [] };
      }
      if (/from routing_checks where id = \$1/.test(text)) return { rows: checks.filter((entry) => entry.id === values[0]) };
      if (/from routing_checks where researcher_id is not distinct from/.test(text)) return { rows: checks.filter((entry) => entry.researcher_id === values[0]).reverse() };
      return { rows: [] };
    }
  };
  return { deps: { pool, model, dataDir: "" } as unknown as Deps, checks, bound };
}

const stage: StageConfig = {
  steps: [
    { type: "embedding", topK: 3, minScore: 0.1, margin: 1, parts: true, onError: "none" },
    { type: "llm", topK: 2, prompt: "{{query}}\n{{candidates}}", showScores: false, allowNone: true, parts: false, onError: "none" }
  ]
};
const routing: Routing = { groups: [{ id: 1, name: "전역", description: "", routerId: 7, procedureRouterId: null }], routers: [{ id: 7, name: "전역 라우터", stage }] };
const draft = (over: Partial<ResearcherDraft> = {}): ResearcherDraft => ({ id: 2, name: "법률", description: "법 판례", keywords: [], type: "folder", config: {}, groupId: 1, enabled: true, router: null, routing: null, ...over });
const query = (text: string, purpose: "tune" | "verify" = "tune") => ({ researcherId: 2, text, kind: "manual" as const, purpose, expect: "select" as const, expectedOthers: [], source: {} });

async function waitFor(runner: ReturnType<typeof createCheckRunner>, id: number, done: (check: RoutingCheck) => boolean) {
  for (let tries = 0; tries < 400; tries += 1) {
    const check = await runner.get(id);
    if (check && done(check)) return check;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("timeout");
}

test("LLM 반복: 반복마다 판정이 갈리면 split, 과반이면 선택. 수집 단계는 자료 수 · 최고 점수. 설정 스냅샷이 남는다", async () => {
  const saved = [researcher(1, "기상", "날씨"), researcher(2, "법률", "법 판례"), researcher(3, "요리", "요리")];
  // 「판례」 질의: 초안(2)을 세 번 중 두 번 고른다(갈림). 「법」 질의: 매번 고른다. 기준 판정도 같은 세 번(과반)이고 [1] 이 과반.
  // 초안 글(법 판례 해석)이 저장된 글(법 판례)과 달라 기준을 따로 돈다.
  const answers = new Map<string, string[]>([["판례 해석", ["[2]", "[1]", "[2]", "[1]", "[1]", "[2]"]], ["법 조문", ["[2]", "[2]", "[2]", "[1]", "[]", "[1]"]]]);
  const used = new Map<string, number>();
  const { deps, bound } = fakeDeps({ saved, chat: (prompt) => {
    const key = [...answers.keys()].find((entry) => prompt.startsWith(entry)) as string;
    const index = used.get(key) ?? 0;
    used.set(key, index + 1);
    return answers.get(key)?.[index] ?? "[]";
  } });
  const collected: string[] = [];
  const ports: CheckPorts = {
    ...defaultCheckPorts(deps),
    routable: async (list) => list,
    routing: async () => routing,
    config: async () => defaultRouterConfig(),
    collect: async (_deps, target, text): Promise<Material[]> => {
      collected.push(`${target.id}:${text}`);
      return text === "법 조문" ? [{ title: "a", text: "x", score: 0.81 }, { title: "b", text: "y", score: 0.77 }] : [];
    }
  };
  const runner = createCheckRunner(deps, ports);
  const changed = draft({ description: "법 판례 해석" });
  const estimate = await runner.estimate({ draft: changed, queries: [query("판례 해석"), query("법 조문", "verify")], stages: ["embedding", "llm", "collect"], repeats: 3 });
  assert.deepEqual(estimate, { queries: 2, embeddingCalls: 2 + 3 + 2, chatCalls: 1 * 2 * (3 + 3) }, "질의 벡터 2 + 캐시 없는 후보 3 + 수집 2, 채팅 = LLM 단계 1 × 질의 2 × (반복 3 + 기준 반복 3)");
  const started = await runner.start({ draft: changed, queries: [query("판례 해석"), query("법 조문", "verify")], stages: ["embedding", "llm", "collect"], repeats: 3 });
  assert.equal(started.status, "queued");
  const check = await waitFor(runner, started.id, (entry) => entry.status === "done" || entry.status === "failed");
  assert.equal(check.status, "done", check.error ?? "");
  assert.deepEqual(check.progress, { done: 2, total: 2 });
  const [split, steady] = check.result?.rows ?? [];
  assert.deepEqual(split.funnel.llm, { runs: 3, selected: 2, split: true });
  assert.equal(split.selected, true, "3번 중 2번 → 과반");
  assert.deepEqual(split.funnel.collect, { materials: 0, topScore: null });
  assert.deepEqual(steady.funnel.llm, { runs: 3, selected: 3, split: false });
  assert.deepEqual(steady.funnel.collect, { materials: 2, topScore: 0.81 });
  assert.equal(check.result?.metrics.all.materialReachRate, 0.5);
  assert.equal(check.result?.metrics.verify.queries, 1);
  assert.equal(check.result?.baseline?.all.positiveSelectRate, 0, "기준 판정은 세 번 중 과반이 [1] 이다");
  assert.deepEqual(check.result?.baseline?.all.stolen, []);
  assert.equal(used.get("판례 해석"), 6, "초안 3 + 기준 3");
  assert.deepEqual(collected, ["2:판례 해석", "2:법 조문"]);
  assert.equal(bound[0].runKey, `check:${started.id}`, "모델 호출은 점검에 바인딩된 클라이언트로");
  const snapshot = check.snapshot;
  assert.deepEqual([snapshot.group, snapshot.router.id, snapshot.router.name, snapshot.embeddingModel, snapshot.chatModel, snapshot.repeats], [{ id: 1, name: "전역" }, 7, "전역 라우터", "e1", "c1", 3]);
  assert.deepEqual(snapshot.compared, ["기상", "요리"]);
  assert.deepEqual(snapshot.queries.map((entry) => entry.text), ["판례 해석", "법 조문"]);
  assert.deepEqual(snapshot.router.stage, stage, "라우터 단계 · 프롬프트가 기록된다");
  assert.equal(check.stale, true, "초안 글이 저장된 글과 달라 지금 설정과 다르다");
  assert.ok(check.result?.usage, "점검 하나의 토큰 장부가 결과에 남는다");
  // 가짜 모델은 HTTP 계측(model/)을 지나지 않아 요청 기록은 비고, 갈래 판정(route)이 이 장부에 적힌 것으로 장부가 연결됐음을 본다.
  assert.ok((check.result?.usage?.routes?.length ?? 0) > 0, "갈래 판정이 점검의 장부에 적혔다");
  assert.deepEqual(snapshot.split, defaultRouterConfig().split, "질의 분해 설정이 스냅샷에 남는다");
});

test("초안이 저장된 상태와 라우팅상 같으면 기준 판정을 다시 돌리지 않고 초안 판정을 쓴다: stolen 없음, 예상 채팅 호출에 기준 몫 0", async () => {
  const saved = [researcher(1, "기상", "날씨"), researcher(2, "법률", "법 판례"), researcher(3, "요리", "요리")];
  // 회마다 다른 조사원 선택이 갈린다(LLM 비결정성). 기준을 따로 물으면 첫 판정과 다른 답이 나올 수 있다.
  let calls = 0;
  const replies = ["[2,1]", "[3]", "[2]", "[]", "[1]"];
  const { deps } = fakeDeps({ saved, chat: () => replies[calls++ % replies.length] as string });
  const runner = createCheckRunner(deps, { ...defaultCheckPorts(deps), routable: async (list) => list, routing: async () => routing, config: async () => defaultRouterConfig() });
  const request = { draft: draft(), queries: [query("판례 해석")], stages: ["embedding" as const, "llm" as const], repeats: 3 };
  const estimate = await runner.estimate(request);
  assert.equal(estimate.chatCalls, 1 * 1 * 3, "LLM 단계 1 × 질의 1 × 반복 3, 기준 0");
  const started = await runner.start(request);
  const check = await waitFor(runner, started.id, (entry) => entry.status === "done" || entry.status === "failed");
  assert.equal(check.status, "done", check.error ?? "");
  assert.equal(calls, 3, "기준 판정에 채팅을 쓰지 않았다");
  const row = check.result?.rows[0];
  assert.deepEqual(row?.funnel.llm, { runs: 3, selected: 2, split: true });
  assert.deepEqual(row?.selectedOthers, [], "다른 조사원(1, 3)은 세 번 중 한 번씩만 → 과반 아님");
  assert.deepEqual(check.result?.metrics.all.stolen, []);
  assert.deepEqual(check.result?.baseline?.all.positiveSelectRate, check.result?.metrics.all.positiveSelectRate);
  await runner.close();
});

test("오래됨: 저장된 조사원 · 비교 조사원 · 모델이 바뀌면 stale, 같으면 아님. rerun 은 같은 세트로 새 기록", async () => {
  const saved = [researcher(1, "기상", "날씨"), researcher(2, "법률", "법 판례")];
  const state = { saved, chat: () => "[2]", embedModel: "e1" };
  const { deps } = fakeDeps(state);
  const runner = createCheckRunner(deps, { ...defaultCheckPorts(deps), routable: async (list) => list, routing: async () => routing, config: async () => defaultRouterConfig() });
  const first = await runner.start({ draft: draft(), queries: [query("판례")], stages: ["embedding", "llm"] });
  await waitFor(runner, first.id, (entry) => entry.status === "done");
  assert.equal((await runner.get(first.id))?.stale, false, "초안 = 저장된 상태");
  state.saved = [researcher(1, "기상", "날씨 기온"), researcher(2, "법률", "법 판례")];
  assert.equal((await runner.get(first.id))?.stale, true, "비교 조사원 글이 바뀜");
  state.saved = saved;
  state.embedModel = "e2";
  assert.equal((await runner.get(first.id))?.stale, true, "임베딩 모델이 바뀜");
  state.embedModel = "e1";
  const again = await runner.rerun(first.id);
  assert.ok(again && again.id !== first.id);
  const rerun = await waitFor(runner, again.id, (entry) => entry.status === "done");
  assert.deepEqual(rerun.snapshot.queries.map((entry) => entry.text), ["판례"]);
  assert.deepEqual((await runner.list(2)).map((entry) => entry.id), [again.id, first.id]);
  await runner.close();
});

test("취소: 진행 중 점검은 cancelled 로 끝나고, close 는 대기 중 점검도 닫는다", async () => {
  const saved = [researcher(1, "기상", "날씨"), researcher(2, "법률", "법 판례")];
  const { deps } = fakeDeps({ saved, chat: () => "[2]" });
  const runner = createCheckRunner(deps, { ...defaultCheckPorts(deps), routable: async (list) => list, routing: async () => routing, config: async () => defaultRouterConfig() });
  const many = Array.from({ length: 40 }, (_value, index) => query(`판례 ${index}`));
  const running = await runner.start({ draft: draft(), queries: many, stages: ["embedding", "llm"], repeats: 5 });
  const second = await runner.start({ draft: draft(), queries: many, stages: ["embedding", "llm"], repeats: 5 });
  const third = await runner.start({ draft: draft(), queries: many, stages: ["embedding", "llm"], repeats: 5 });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal((await runner.get(third.id))?.status, "queued", "동시 2개 상한");
  const cancelled = await runner.cancel(running.id);
  assert.equal(cancelled?.status, "cancelled");
  assert.ok((cancelled?.progress.done ?? 0) < many.length);
  await runner.close();
  assert.equal((await runner.get(second.id))?.status, "cancelled");
  assert.ok(["cancelled", "done"].includes((await runner.get(third.id))?.status as string));
});

test("대기열 상한: 기다리는 점검이 maxQueuedChecks 개면 다음 시작은 CheckQueueFull, DB 의 queued 행도 그 수를 넘지 않는다", async () => {
  const saved = [researcher(1, "기상", "날씨"), researcher(2, "법률", "법 판례")];
  const { deps, checks } = fakeDeps({ saved, chat: () => "[2]" });
  // 모델 호출이 끝나지 않게 막아 진행 중 2개 + 대기를 채운다.
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const slow = { ...deps, model: { ...deps.model, forRun: () => ({ ...deps.model, chat: async () => (await gate, "[2]") }) } } as unknown as Deps;
  const runner = createCheckRunner(slow, { ...defaultCheckPorts(slow), routable: async (list) => list, routing: async () => routing, config: async () => defaultRouterConfig() });
  const request = { draft: draft(), queries: [query("판례")], stages: ["embedding" as const, "llm" as const] };
  for (let index = 0; index < 2 + maxQueuedChecks; index += 1) await runner.start(request);
  await assert.rejects(runner.start(request), CheckQueueFull);
  await assert.rejects(runner.rerun(1), CheckQueueFull, "다시 돌리기도 같은 상한");
  assert.equal(checks.filter((row) => row.status === "queued").length, maxQueuedChecks);
  assert.equal(checks.length, 2 + maxQueuedChecks, "거절된 요청은 행을 만들지 않는다");
  release();
  await runner.close();
});

test("재시작: 이전 프로세스가 남긴 queued · running 행은 첫 사용 때 failed(interrupted)로 닫히고 조사원별 보존 상한으로 정리된다", async () => {
  const saved = [researcher(1, "기상", "날씨"), researcher(2, "법률", "법 판례")];
  const left = Array.from({ length: retainedChecksPerResearcher + 5 }, (_value, index) => ({
    id: index + 1, researcher_id: 2, status: index % 2 === 0 ? "queued" : "running", progress_done: 0, progress_total: 1, snapshot: { draft: draft(), fingerprint: "old" }, result: null, error: null, created_at: new Date(), finished_at: null
  }));
  const { deps, checks } = fakeDeps({ saved, chat: () => "[2]" }, left);
  const runner = createCheckRunner(deps, { ...defaultCheckPorts(deps), routable: async (list) => list, routing: async () => routing, config: async () => defaultRouterConfig() });
  const listed = await runner.list(2);
  assert.ok(checks.every((row) => row.status === "failed" && row.error === "interrupted"));
  assert.equal(checks.length, retainedChecksPerResearcher, "남은 행은 보존 상한까지만");
  assert.equal(listed.length, retainedChecksPerResearcher);
  await runner.close();
});
