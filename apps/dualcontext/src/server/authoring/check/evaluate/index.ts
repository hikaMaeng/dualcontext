// 점검 엔진: 초안을 끼운 후보로 그 그룹의 실제 라우터 갈래를 돌려 질의마다 깔때기를 만든다.
// 갈래 구성 · 단계 실행은 routing/index 의 lanes · runLane 을 그대로 쓴다(실제 라우팅과 같은 코드). 벡터만 DB 에 쓰지 않는 계산(createDraftVectors)으로 바꾼다.
import type { Material, Researcher, ResearcherDraft, RoutingCheckRow, RoutingCheckStage, RoutingFunnel } from "dualcontext_domain/common";
import { isRunAborted } from "dualcontext_domain/common";
import type { Deps } from "../../../augment/index.js";
import { listResearchers } from "../../../admin/researchers/index.js";
import { collect } from "../../../collect/index.js";
import { excludeUnready } from "../../../datasets/model/index.js";
import { readRouting, type Routing } from "../../../routing/groups/index.js";
import { createSelectors, type Lane, type ResearcherEnv } from "../../../routing/index.js";
import { researcherLanes } from "../../../routing/lanes/index.js";
import { createDraftVectors, draftResearcherId, withDraft } from "../../draft/index.js";
import { embeddingStage, embeddingVerdicts, scoringRule } from "./verdict.js";

/** 점검이 바깥에서 얻는 것. 기본은 DB · 실제 수집기이고, 시험은 바꿔 끼운다. */
export type CheckPorts = {
  /** 저장된 조사원 전부(초안을 끼우기 전). */
  saved: () => Promise<Researcher[]>;
  /** 라우팅 후보 거르기: 실제 증강 경로와 같은 규칙(데이터셋 준비 안 된 조사원 제외, datasets/model 의 excludeUnready). */
  routable: (researchers: Researcher[]) => Promise<Researcher[]>;
  routing: () => Promise<Routing>;
  collect: (deps: Deps, researcher: Researcher, query: string) => Promise<Material[]>;
};

export function defaultCheckPorts(deps: Deps): CheckPorts {
  return {
    saved: () => listResearchers(deps.pool),
    routable: (researchers) => excludeUnready(deps.pool, researchers),
    routing: () => readRouting(deps.pool),
    collect: (bound, researcher, query) => collect(bound.pool, bound.model, bound.dataDir, researcher, query, { ...(bound.signal ? { signal: bound.signal } : {}), ...(bound.collectors ? { queues: bound.collectors } : {}) })
  };
}

export type CheckQuery = RoutingCheckRow["query"];

/** 점검 대상의 갈래: 초안이 들어간(또는 들어갈) 갈래와, 비교한 조사원(같은 갈래의 다른 후보). */
export type CheckPlan = {
  draft: ResearcherDraft;
  targetId: number;
  /** 초안 id 가 저장된 조사원인가(점검 기록의 researcher_id). */
  saved: boolean;
  lane: Lane;
  /** 초안 없이 저장된 상태의 같은 갈래(빼앗기 비교). */
  baseLane: Lane;
  routerId: number | null;
  compared: Researcher[];
};

/**
 * 초안이 들어갈 갈래를 정한다: 개별 라우터면 그 조사원 하나의 갈래, 아니면 그룹 id 의 갈래(없으면 기본 그룹).
 * 초안이 후보에서 빠졌으면(비활성 · 데이터셋 준비 안 됨) 갈래는 그대로 두고 후보에 없을 뿐이다(탈락 이유 not-candidate).
 * 기준(baseLane)은 저장된 상태 그대로의 같은 갈래다(새 초안이면 그 조사원이 없다).
 */
export async function planCheck(ports: CheckPorts, draft: ResearcherDraft): Promise<CheckPlan> {
  const [saved, routing] = await Promise.all([ports.saved(), ports.routing()]);
  const [withIt, base] = await Promise.all([ports.routable(withDraft(saved, draft)), ports.routable(saved)]);
  const targetId = draft.id ?? draftResearcherId;
  const [lanes, baseLanes] = [researcherLanes(routing, withIt), researcherLanes(routing, base)];
  const byGroup = (list: Lane[]) => list.find((lane) => lane.groupId === draft.groupId) ?? list[0];
  const lane: Lane = draft.router
    ? (lanes.individual.find((entry) => entry.candidates[0]?.id === targetId) ?? { kind: "individual", groupId: draft.groupId, name: draft.name, router: draft.name, stage: draft.router, candidates: [] })
    : byGroup(lanes.groups);
  const baseLane = draft.router ? (baseLanes.individual.find((entry) => entry.candidates[0]?.id === targetId) ?? { ...lane, candidates: [] }) : byGroup(baseLanes.groups);
  const group = routing.groups.find((entry) => entry.id === lane.groupId);
  return { draft, targetId, saved: draft.id !== null && saved.some((researcher) => researcher.id === draft.id), lane, baseLane, routerId: lane.kind === "group" ? (group?.routerId ?? null) : null, compared: lane.candidates.filter((researcher) => researcher.id !== targetId) };
}

export type EvaluateInput = {
  plan: CheckPlan;
  queries: CheckQuery[];
  stages: RoutingCheckStage[];
  repeats: number;
  baseline: boolean;
  signal?: AbortSignal;
  onProgress?: (done: number) => Promise<void> | void;
};
export type Evaluation = { rows: RoutingCheckRow[]; baselineRows: RoutingCheckRow[] | null };

/** 갈래 하나에서 질의 하나를 돌린 판정(대상 조사원 기준). collect 는 호출자가 붙인다. */
async function judge(selectors: ReturnType<typeof createSelectors>, lane: Lane, env: ResearcherEnv, targetId: number, input: { llm: boolean; repeats: number }) {
  const isCandidate = lane.candidates.some((researcher) => researcher.id === targetId);
  const names = new Map(lane.candidates.map((researcher) => [researcher.id, researcher.name]));
  const firstStage = embeddingStage(lane.stage);
  let embedding: RoutingFunnel["embedding"] = null;
  let selectedIds: number[];
  if (firstStage.steps.length > 0) {
    const selection = await selectors.runLane(lane, env, { stage: firstStage });
    selectedIds = selection.selected.map((researcher) => researcher.id);
    const rule = scoringRule(firstStage, selection.steps ?? []);
    if (rule) {
      const verdicts = embeddingVerdicts(selection.scores ?? [], rule);
      const own = verdicts.get(targetId);
      const ranked = [...verdicts.entries()].sort((a, b) => a[1].rank - b[1].rank);
      embedding = {
        score: own?.score ?? null,
        rank: own?.rank ?? null,
        topScore: ranked[0]?.[1].score ?? null,
        minScore: rule.minScore,
        margin: rule.margin,
        topK: rule.topK,
        passed: own?.passed ?? false,
        reason: own ? own.reason : isCandidate ? null : "not-candidate",
        competitors: ranked.filter(([id]) => id !== targetId).slice(0, 5).map(([id, verdict]) => ({ name: names.get(id) ?? String(id), score: verdict.score }))
      };
    }
  } else selectedIds = lane.candidates.map((researcher) => researcher.id);
  if (embedding && !isCandidate) embedding.reason = "not-candidate";

  const hasLlm = lane.stage.steps.some((step) => step.type === "llm");
  if (!input.llm || !hasLlm) {
    return { embedding, llm: input.llm ? { runs: 0, selected: 0, split: false, note: "no-llm-step" } : null, selected: selectedIds.includes(targetId), others: selectedIds.filter((id) => id !== targetId).map((id) => names.get(id) ?? String(id)) };
  }
  let hits = 0;
  let others: string[] = [];
  for (let run = 0; run < input.repeats; run += 1) {
    const selection = await selectors.runLane(lane, env);
    if (selection.selected.some((researcher) => researcher.id === targetId)) hits += 1;
    if (run === 0) others = selection.selected.filter((researcher) => researcher.id !== targetId).map((researcher) => researcher.name);
  }
  // 최종 선택은 반복의 과반이다. 갈린 질의(1 ≤ 선택 < 반복)는 split 으로 표시한다.
  return { embedding, llm: { runs: input.repeats, selected: hits, split: hits > 0 && hits < input.repeats }, selected: hits * 2 > input.repeats, others };
}

/**
 * 질의마다 깔때기(후보 → 임베딩 → LLM → 수집)와 저장된 상태의 기준 판정(baseline)을 만든다. 질의 사이에서 취소 신호를 확인한다.
 * 질의 분해는 하지 않는다(통째 질의 하나의 판정). 모델 호출은 deps.model 을 지난다(작업이면 실행에 바인딩된 것).
 */
export async function evaluateQueries(deps: Deps, ports: CheckPorts, input: EvaluateInput): Promise<Evaluation> {
  const { plan } = input;
  const routing = await ports.routing();
  const selectors = createSelectors(deps.pool, deps.model, { routing: async () => routing, researcherVectors: createDraftVectors(deps) });
  const target = plan.lane.candidates.find((researcher) => researcher.id === plan.targetId);
  const llm = input.stages.includes("llm");
  const rows: RoutingCheckRow[] = [];
  const baselineRows: RoutingCheckRow[] = [];
  for (const [index, query] of input.queries.entries()) {
    if (input.signal?.aborted) throw input.signal.reason ?? new Error("aborted");
    const env = selectors.researcherEnv(query.text);
    const outcome = await judge(selectors, plan.lane, env, plan.targetId, { llm, repeats: input.repeats });
    let collected: RoutingFunnel["collect"] = null;
    if (input.stages.includes("collect") && outcome.selected && target) {
      try {
        const materials = await ports.collect(deps, target, query.text);
        const scores = materials.map((material) => material.score).filter((score): score is number => typeof score === "number");
        collected = { materials: materials.length, topScore: scores.length > 0 ? Math.max(...scores) : null };
      } catch (error) {
        if (isRunAborted(error) || input.signal?.aborted) throw error;
        collected = { materials: 0, topScore: null, error: (error instanceof Error ? error.message : String(error)).slice(0, 200) };
      }
    }
    const group = plan.lane.kind === "group" ? plan.lane.name : (routing.groups.find((entry) => entry.id === plan.lane.groupId)?.name ?? plan.lane.name);
    rows.push({ query, group, router: plan.lane.router, funnel: { candidates: plan.lane.candidates.length, embedding: outcome.embedding, llm: outcome.llm, collect: collected }, selected: outcome.selected, correct: query.expect === "select" ? outcome.selected : !outcome.selected, selectedOthers: outcome.others });
    if (input.baseline) {
      // 같은 질의 임베딩을 함께 쓴다. 기준 판정의 LLM 은 한 번만 돈다(비용 상한).
      const base = await judge(selectors, plan.baseLane, { ...selectors.researcherEnv(query.text), embedQuery: env.embedQuery }, plan.targetId, { llm, repeats: 1 });
      baselineRows.push({ query, group, router: plan.baseLane.router, funnel: { candidates: plan.baseLane.candidates.length, embedding: base.embedding, llm: base.llm, collect: null }, selected: base.selected, correct: query.expect === "select" ? base.selected : !base.selected, selectedOthers: base.others });
    }
    await input.onProgress?.(index + 1);
  }
  return { rows, baselineRows: input.baseline ? baselineRows : null };
}
