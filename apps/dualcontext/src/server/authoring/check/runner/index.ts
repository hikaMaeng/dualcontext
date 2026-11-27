// 점검 작업(LLM · 수집 단계): 대기열 · 동시 실행 상한 · 진행률 · 취소. 결과는 routing_checks 에 남는다.
import { maxCheckRepeats, type RoutingCheck, type RoutingCheckEstimate, type RoutingCheckRequest, type RoutingQueryInput, type SplitConfig } from "dualcontext_domain/common";
import type { Deps } from "../../../augment/index.js";
import { researcherText } from "../../../routing/text/index.js";
import { embeddingKey } from "../../../routing/vectors/index.js";
import { createLedger } from "../../../tokens/ledger/index.js";
import { withUsage } from "../../../tokens/scope/index.js";
import { listQueries } from "../../queries/index.js";
import { evaluateQueries, planCheck, type CheckPlan, type CheckPorts, type CheckQuery } from "../evaluate/index.js";
import { checkResult } from "../metrics/index.js";
import { fingerprintOf, researcherAsDraft, snapshotOf } from "../snapshot/index.js";
import { closeInterrupted, finishCheck, insertCheck, listChecks, markRunning, pruneChecks, readCheck, saveProgress } from "../store/index.js";

/** 동시에 도는 점검 수. 나머지는 queued 로 기다린다. */
export const maxConcurrentChecks = 2;
/** 기다릴 수 있는 점검 수(출발값). 넘으면 시작을 거절한다(관리 API 는 429). DB 의 queued 행도 이 수를 넘지 않는다(행은 대기열에 넣을 때만 만든다). */
export const maxQueuedChecks = 20;

/** 대기열이 찼다(관리 API 가 429 로 바꾼다). */
export class CheckQueueFull extends Error {
  constructor() {
    super(`check queue is full (${maxQueuedChecks} waiting)`);
  }
}

export type CheckRunner = {
  estimate: (request: RoutingCheckRequest) => Promise<RoutingCheckEstimate>;
  start: (request: RoutingCheckRequest) => Promise<RoutingCheck>;
  get: (id: number) => Promise<RoutingCheck | null>;
  /** 조사원(null = 새 초안 기록)의 최근 점검. stale 은 지금 설정의 fingerprint 와 비교해 채운다. */
  list: (researcherId: number | null) => Promise<RoutingCheck[]>;
  cancel: (id: number) => Promise<RoutingCheck | null>;
  /** 같은 질의 세트를 지금 설정으로 다시 돌린다(새 기록). */
  rerun: (id: number) => Promise<RoutingCheck | null>;
  /** 종료: 진행 중 점검을 취소(cancelled)하고 기다린다. */
  close: () => Promise<void>;
};

const toQuery = (input: Pick<RoutingQueryInput, "text" | "kind" | "purpose" | "expect"> & { id?: number }): CheckQuery => ({ ...(input.id !== undefined ? { id: input.id } : {}), text: input.text, kind: input.kind, purpose: input.purpose, expect: input.expect });

/** 요청의 질의, 없으면 대상 조사원의 저장된 세트 + 공통 세트(새 초안이면 공통 세트만). */
export async function resolveQueries(deps: Deps, researcherId: number | null, queries: RoutingQueryInput[] | undefined): Promise<CheckQuery[]> {
  if (queries) return queries.map(toQuery);
  return (await listQueries(deps.pool, researcherId, { includeCommon: true })).map(toQuery);
}

/** 반복 횟수: 1..maxCheckRepeats, 기본 1. */
export const repeatsOf = (value: number | undefined) => Math.min(maxCheckRepeats, Math.max(1, Math.floor(value ?? 1)));

/**
 * 시작 전 예상 호출 수(상한 근사). 임베딩 = 질의 벡터 + 캐시에 없는 후보 글(초안 포함) + R4 글 + 수집(질의마다 1, 벡터 조사원의 질의 임베딩).
 * 채팅 = LLM 단계 수 × 질의 × (반복 + 기준 반복). 기준은 초안과 같은 반복 횟수로 판정하고, 초안 갈래가 저장된 상태와 라우팅상 같으면(plan.baseSame)
 * 초안 판정을 그대로 써서 0 이다. 수집기의 질의 재작성 같은 부수 호출은 넣지 않는다.
 */
export async function estimateCheck(deps: Deps, plan: CheckPlan, input: { queries: number; stages: Pick<RoutingCheckRequest, "stages">["stages"]; repeats: number; baseline: boolean; split: SplitConfig }): Promise<RoutingCheckEstimate> {
  const model = (await deps.model.settings()).embedding.model;
  const candidates = [...plan.lane.candidates, ...plan.baseLane.candidates.filter((researcher) => !plan.lane.candidates.some((entry) => entry.id === researcher.id))];
  const savedIds = candidates.map((researcher) => researcher.id).filter((id) => id > 0);
  const { rows } = savedIds.length > 0 ? await deps.pool.query<{ id: number; embedding_key: string | null }>(`select id, embedding_key from researchers where id = any($1)`, [savedIds]) : { rows: [] };
  const keys = new Map(rows.map((row) => [row.id, row.embedding_key]));
  const uncached = candidates.filter((researcher) => keys.get(researcher.id) !== embeddingKey(model, researcherText(researcher))).length;
  const embeddingSteps = plan.lane.stage.steps.filter((step) => step.type === "embedding");
  const r4Texts = embeddingSteps.some((step) => step.examples || step.text === "embedding-text")
    ? candidates.reduce((sum, researcher) => sum + (researcher.routing?.examples?.length ?? 0) + (researcher.routing?.embeddingText?.trim() ? 1 : 0), 0)
    : 0;
  const llmSteps = plan.lane.stage.steps.filter((step) => step.type === "llm").length;
  const collectCalls = input.stages.includes("collect") ? input.queries : 0;
  const llm = input.stages.includes("llm");
  // 질의 분해: 하위 질문마다 질의 임베딩 1(상한 maxParts), LLM 분해는 질의마다 채팅 1(LLM 단계를 돌릴 때만 분해한다).
  const splits = input.split.method === "none" || (input.split.method === "llm" && !llm) ? 0 : input.split.maxParts;
  const llmParts = plan.lane.stage.steps.filter((step) => step.type === "llm" && step.parts).length;
  return {
    queries: input.queries,
    embeddingCalls: input.queries * (1 + splits) + uncached + r4Texts + collectCalls,
    chatCalls: llm ? (llmSteps + llmParts * splits) * input.queries * (input.repeats + (input.baseline && !plan.baseSame ? input.repeats : 0)) + (input.split.method === "llm" ? input.queries : 0) : 0
  };
}

/** 서버가 하나 만든다. 만들 때는 아무것도 시작하지 않는다. */
export function createCheckRunner(deps: Deps, ports: CheckPorts): CheckRunner {
  // 상태: 진행 중 점검의 AbortController 와 끝남 약속. 키 = checkId, 범위 · 수명 = 프로세스 · 점검 하나, 상한 = maxConcurrentChecks,
  // 비우는 쪽 = 점검 종료 시 run 의 finally.
  const active = new Map<number, { controller: AbortController; done: Promise<void> }>();
  // 상태: 대기 중 점검(요청 · 계획). 키 = checkId, 범위 · 수명 = 프로세스 · 시작 전까지, 상한 = maxQueuedChecks(넘으면 start 가 CheckQueueFull),
  // 비우는 쪽 = pump(시작) · cancel · close. DB 의 queued 행은 여기 든 것과 1:1 이고, 프로세스가 죽어 남은 행은 다음 시작의 recover 가 닫는다.
  const waiting: { id: number; plan: CheckPlan; queries: CheckQuery[]; request: RoutingCheckRequest }[] = [];
  let closing = false;
  // 첫 사용 때 한 번: 이전 프로세스가 남긴 대기 · 진행 중 기록을 닫고(failed, interrupted) 조사원별 보존 상한으로 정리한다.
  let recovered: Promise<void> | null = null;
  const recover = () => (recovered ??= closeInterrupted(deps.pool).then(() => pruneChecks(deps.pool)));

  async function models() {
    const settings = await deps.model.settings();
    return { embeddingModel: settings.embedding.model, chatModel: settings.chat.model };
  }

  async function run(job: (typeof waiting)[number]) {
    const controller = new AbortController();
    const done = (async () => {
      const bound: Deps = { ...deps, model: deps.model.forRun({ runKey: `check:${job.id}`, signal: controller.signal }), signal: controller.signal };
      try {
        await markRunning(deps.pool, job.id);
        // 점검 하나의 토큰 장부: 결과(usage)에 남긴다.
        const ledger = createLedger();
        const evaluation = await withUsage({ ledger, stage: "authoring" }, () =>
          evaluateQueries(bound, ports, {
            plan: job.plan,
            queries: job.queries,
            stages: job.request.stages,
            repeats: repeatsOf(job.request.repeats),
            baseline: job.request.compareBaseline ?? true,
            signal: controller.signal,
            onProgress: (count) => saveProgress(deps.pool, job.id, count)
          })
        );
        const usage = ledger.snapshot();
        ledger.close();
        await finishCheck(deps.pool, job.id, "done", checkResult(evaluation.rows, evaluation.baselineRows, usage), null);
      } catch (error) {
        if (controller.signal.aborted) await finishCheck(deps.pool, job.id, "cancelled", null, null).catch(() => undefined);
        else await finishCheck(deps.pool, job.id, "failed", null, (error instanceof Error ? error.message : String(error)).slice(0, 500)).catch(() => undefined);
      } finally {
        active.delete(job.id);
        pump();
      }
    })();
    active.set(job.id, { controller, done });
  }

  function pump() {
    while (!closing && active.size < maxConcurrentChecks && waiting.length > 0) void run(waiting.shift() as (typeof waiting)[number]);
  }

  /** 지금 설정의 fingerprint 와 비교해 stale 을 채운다. 저장된 조사원은 저장된 상태가 「지금 설정」이다. */
  async function withStale(checks: RoutingCheck[]): Promise<RoutingCheck[]> {
    if (checks.length === 0) return checks;
    const [saved, current, config] = await Promise.all([ports.saved(), models(), ports.config()]);
    const out: RoutingCheck[] = [];
    for (const check of checks) {
      const researcher = check.researcherId === null ? undefined : saved.find((entry) => entry.id === check.researcherId);
      const draft = researcher ? researcherAsDraft(researcher) : check.snapshot.draft;
      const plan = await planCheck(ports, draft);
      out.push({ ...check, stale: fingerprintOf({ draft, stage: plan.lane.stage, compared: plan.compared, split: config.split, ...current }) !== check.snapshot.fingerprint });
    }
    return out;
  }

  async function start(request: RoutingCheckRequest): Promise<RoutingCheck> {
    await recover();
    if (closing) throw new Error("check runner is closing");
    if (waiting.length >= maxQueuedChecks) throw new CheckQueueFull();
    const plan = await planCheck(ports, request.draft);
    const queries = await resolveQueries(deps, plan.saved ? request.draft.id : null, request.queries);
    const [routing, config] = await Promise.all([ports.routing(), ports.config()]);
    const snapshot = snapshotOf(plan, { queries, stages: request.stages, repeats: repeatsOf(request.repeats), split: config.split, ...(await models()), groupName: routing.groups.find((group) => group.id === plan.lane.groupId)?.name ?? plan.lane.name });
    // 위의 await 사이에 다른 요청이 자리를 채웠을 수 있다: 행을 만들기 직전에 다시 본다.
    if (waiting.length >= maxQueuedChecks) throw new CheckQueueFull();
    const check = await insertCheck(deps.pool, plan.saved ? request.draft.id : null, snapshot, queries.length);
    waiting.push({ id: check.id, plan, queries, request });
    pump();
    return check;
  }

  return {
    async estimate(request) {
      const plan = await planCheck(ports, request.draft);
      const queries = await resolveQueries(deps, plan.saved ? request.draft.id : null, request.queries);
      return estimateCheck(deps, plan, { queries: queries.length, stages: request.stages, repeats: repeatsOf(request.repeats), baseline: request.compareBaseline ?? true, split: (await ports.config()).split });
    },
    start,
    async get(id) {
      const check = await readCheck(deps.pool, id);
      return check ? (await withStale([check]))[0] : null;
    },
    async list(researcherId) {
      await recover();
      return withStale(await listChecks(deps.pool, researcherId));
    },
    async cancel(id) {
      const index = waiting.findIndex((job) => job.id === id);
      if (index >= 0) {
        waiting.splice(index, 1);
        await finishCheck(deps.pool, id, "cancelled", null, null);
      }
      active.get(id)?.controller.abort();
      await active.get(id)?.done;
      return readCheck(deps.pool, id);
    },
    async rerun(id) {
      const check = await readCheck(deps.pool, id);
      if (!check) return null;
      const saved = check.researcherId === null ? undefined : (await ports.saved()).find((researcher) => researcher.id === check.researcherId);
      return start({
        draft: saved ? researcherAsDraft(saved) : check.snapshot.draft,
        queries: check.snapshot.queries.map((query) => ({ researcherId: check.researcherId, text: query.text, kind: query.kind, purpose: query.purpose, expect: query.expect, expectedOthers: [], source: {} })),
        stages: check.snapshot.stages,
        repeats: check.snapshot.repeats,
        compareBaseline: check.result ? check.result.baseline !== null : true
      });
    },
    async close() {
      closing = true;
      for (const job of waiting.splice(0)) await finishCheck(deps.pool, job.id, "cancelled", null, null).catch(() => undefined);
      for (const entry of active.values()) entry.controller.abort();
      await Promise.all([...active.values()].map((entry) => entry.done));
    }
  };
}
