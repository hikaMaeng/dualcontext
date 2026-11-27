import assert from "node:assert/strict";
import test from "node:test";
import type { Material, Researcher, ResearcherDraft, RoutingCheck, StageConfig } from "dualcontext_domain/common";
import type { Deps } from "../../../augment/index.js";
import type { ModelClient } from "../../../model/index.js";
import type { Routing } from "../../../routing/groups/index.js";
import { createCheckRunner, defaultCheckPorts, type CheckPorts } from "../index.js";

const vocab = ["날씨", "법", "판례", "요리"];
const vectorOf = (text: string) => [...vocab.map((word) => (text.includes(word) ? 1 : 0)), 0.2];
const researcher = (id: number, name: string, description: string): Researcher => ({ id, name, description, keywords: [], enabled: true, type: "folder", config: {}, procedureIds: [], defaultProcedureId: null, groupId: 1, router: null, routing: null });

type CheckRow = { id: number; researcher_id: number | null; status: string; progress_done: number; progress_total: number; snapshot: unknown; result: unknown; error: string | null; created_at: Date; finished_at: Date | null };

/** routing_checks 를 메모리로 흉내 내는 가짜 DB. 조사원 목록은 saved 를 돌려준다(바꿔 가며 「오래됨」을 본다). */
function fakeDeps(state: { saved: Researcher[]; chat: (prompt: string, call: number) => string; embedModel?: string }) {
  const checks: CheckRow[] = [];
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
  // 「판례」 질의: 초안(2)을 세 번 중 두 번 고른다(갈림). 「법」 질의: 매번 고른다. 기준 판정(한 번)은 [1].
  const answers = new Map<string, string[]>([["판례 해석", ["[2]", "[1]", "[2]", "[1]"]], ["법 조문", ["[2]", "[2]", "[2]", "[1]"]]]);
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
    collect: async (_deps, target, text): Promise<Material[]> => {
      collected.push(`${target.id}:${text}`);
      return text === "법 조문" ? [{ title: "a", text: "x", score: 0.81 }, { title: "b", text: "y", score: 0.77 }] : [];
    }
  };
  const runner = createCheckRunner(deps, ports);
  const estimate = await runner.estimate({ draft: draft(), queries: [query("판례 해석"), query("법 조문", "verify")], stages: ["embedding", "llm", "collect"], repeats: 3 });
  assert.deepEqual(estimate, { queries: 2, embeddingCalls: 2 + 3 + 2, chatCalls: 1 * 2 * (3 + 1) }, "질의 벡터 2 + 캐시 없는 후보 3 + 수집 2, 채팅 = LLM 단계 1 × 질의 2 × (반복 3 + 기준 1)");
  const started = await runner.start({ draft: draft(), queries: [query("판례 해석"), query("법 조문", "verify")], stages: ["embedding", "llm", "collect"], repeats: 3 });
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
  assert.equal(check.result?.baseline?.all.positiveSelectRate, 0, "기준 판정은 [1] 만 골랐다");
  assert.deepEqual(collected, ["2:판례 해석", "2:법 조문"]);
  assert.equal(bound[0].runKey, `check:${started.id}`, "모델 호출은 점검에 바인딩된 클라이언트로");
  const snapshot = check.snapshot;
  assert.deepEqual([snapshot.group, snapshot.router.id, snapshot.router.name, snapshot.embeddingModel, snapshot.chatModel, snapshot.repeats], [{ id: 1, name: "전역" }, 7, "전역 라우터", "e1", "c1", 3]);
  assert.deepEqual(snapshot.compared, ["기상", "요리"]);
  assert.deepEqual(snapshot.queries.map((entry) => entry.text), ["판례 해석", "법 조문"]);
  assert.deepEqual(snapshot.router.stage, stage, "라우터 단계 · 프롬프트가 기록된다");
  assert.equal(check.stale, false, "초안이 저장된 조사원과 같고 설정이 바뀌지 않았다");
});

test("오래됨: 저장된 조사원 · 비교 조사원 · 모델이 바뀌면 stale, 같으면 아님. rerun 은 같은 세트로 새 기록", async () => {
  const saved = [researcher(1, "기상", "날씨"), researcher(2, "법률", "법 판례")];
  const state = { saved, chat: () => "[2]", embedModel: "e1" };
  const { deps } = fakeDeps(state);
  const runner = createCheckRunner(deps, { ...defaultCheckPorts(deps), routable: async (list) => list, routing: async () => routing });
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
  const runner = createCheckRunner(deps, { ...defaultCheckPorts(deps), routable: async (list) => list, routing: async () => routing });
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
