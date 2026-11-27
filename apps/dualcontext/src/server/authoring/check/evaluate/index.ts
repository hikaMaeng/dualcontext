// 점검 엔진: 초안을 끼운 후보로 그 그룹의 실제 라우터 갈래를 돌려 질의마다 깔때기를 만든다.
// 갈래 구성 · 단계 실행은 routing/index 의 lanes · runLane 을 그대로 쓴다(실제 라우팅과 같은 코드). 벡터만 DB 에 쓰지 않는 계산(createDraftVectors)으로 바꾼다.
import type { Material, Researcher, ResearcherDraft, RouterConfig, RoutingCheckRow, RoutingCheckStage, RoutingFunnel, StageConfig } from "dualcontext_domain/common";
import type { Selection } from "dualcontext_domain/server";
import { isRunAborted } from "dualcontext_domain/common";
import type { Deps } from "../../../augment/index.js";
import { listResearchers } from "../../../admin/researchers/index.js";
import { collect } from "../../../collect/index.js";
import { excludeUnready } from "../../../datasets/model/index.js";
import { readRouterConfig } from "../../../routing/config/index.js";
import { readRouting, type Routing } from "../../../routing/groups/index.js";
import { createSelectors, type Lane, type ResearcherEnv } from "../../../routing/index.js";
import { researcherLanes } from "../../../routing/lanes/index.js";
import { createDraftVectors, draftResearcherId, withDraft } from "../../draft/index.js";
import { majorityIds, sameRouting } from "./baseline.js";
import { embeddingStage, embeddingVerdicts, scoringRule } from "./verdict.js";

/** 점검이 바깥에서 얻는 것. 기본은 DB · 실제 수집기이고, 시험은 바꿔 끼운다. */
export type CheckPorts = {
  /** 저장된 조사원 전부(초안을 끼우기 전). */
  saved: () => Promise<Researcher[]>;
  /** 라우팅 후보 거르기: 실제 증강 경로와 같은 규칙(데이터셋 준비 안 된 조사원 제외, datasets/model 의 excludeUnready). */
  routable: (researchers: Researcher[]) => Promise<Researcher[]>;
  routing: () => Promise<Routing>;
  /** 라우터 공통 설정(질의 분해 split 을 쓴다). */
  config: () => Promise<RouterConfig>;
  collect: (deps: Deps, researcher: Researcher, query: string) => Promise<Material[]>;
};

export function defaultCheckPorts(deps: Deps): CheckPorts {
  return {
    saved: () => listResearchers(deps.pool),
    routable: (researchers) => excludeUnready(deps.pool, researchers),
    routing: () => readRouting(deps.pool),
    config: () => readRouterConfig(deps.pool),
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
  /** 초안 갈래와 기준 갈래가 라우팅상 같은가(baseline 의 sameRouting). 같으면 기준 판정은 초안 판정을 그대로 쓴다(모델 호출 없음). */
  baseSame: boolean;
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
  return {
    draft,
    targetId,
    saved: draft.id !== null && saved.some((researcher) => researcher.id === draft.id),
    lane,
    baseLane,
    routerId: lane.kind === "group" ? (group?.routerId ?? null) : null,
    compared: lane.candidates.filter((researcher) => researcher.id !== targetId),
    baseSame: sameRouting(lane, baseLane)
  };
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

type Selectors = ReturnType<typeof createSelectors>;
/** 질의 하나의 물음들: 통째 질의(첫 항목)와 하위 질문. 갈래 · 기준 판정이 같은 질의 임베딩을 함께 쓴다. */
type Asked = { text: string; env: ResearcherEnv }[];
type Judged = {
  embedding: RoutingFunnel["embedding"];
  llm: RoutingFunnel["llm"];
  parts: NonNullable<RoutingFunnel["parts"]>;
  selected: boolean;
  others: string[];
  undecided?: "llm-required";
};

/** 갈래 판정 하나에서 대상 조사원의 임베딩 풀이. 점수표를 만든 규칙은 그 판정이 실제로 돈 단계(stage)와 단계 기록으로 고른다. */
function embeddingOf(selection: Selection<Researcher>, stage: StageConfig, lane: Lane, targetId: number): RoutingFunnel["embedding"] {
  const rule = scoringRule(stage, selection.steps ?? []);
  if (!rule) return null;
  const isCandidate = lane.candidates.some((researcher) => researcher.id === targetId);
  const names = new Map(lane.candidates.map((researcher) => [researcher.id, researcher.name]));
  const verdicts = embeddingVerdicts(selection.scores ?? [], rule);
  const own = verdicts.get(targetId);
  const ranked = [...verdicts.entries()].sort((a, b) => a[1].rank - b[1].rank);
  return {
    score: own?.score ?? null,
    rank: own?.rank ?? null,
    topScore: ranked[0]?.[1].score ?? null,
    minScore: rule.minScore,
    margin: rule.margin,
    topK: rule.topK,
    passed: own?.passed ?? false,
    reason: !isCandidate ? "not-candidate" : (own?.reason ?? null),
    competitors: ranked.filter(([id]) => id !== targetId).slice(0, 5).map(([id, verdict]) => ({ name: names.get(id) ?? String(id), score: verdict.score }))
  };
}

/**
 * 갈래 하나에서 질의 하나를 판정한다(대상 조사원 기준). 실제 라우팅(selectForQuery)과 같이 통째 질의와 하위 질문(part 규칙: parts 단계만,
 * partTopK 로 자름)을 각각 돌려 선택의 합집합을 쓴다.
 * - LLM 을 돌리지 않으면 「임베딩 단계」(첫 LLM 단계 앞까지)만 돈다. 갈래의 첫 단계가 LLM 이면 판정할 수 없다(undecided).
 * - LLM 을 돌리면 갈래 전체를 repeats 번 돌려 과반이면 선택, 갈리면 split. 하위 질문 선택 · 다른 조사원 선택도 같은 반복의 과반이다
 *   (첫 회만 쓰면 같은 입력에서도 LLM 출력이 갈려 빼앗기 지표가 흔들린다).
 */
async function judge(selectors: Selectors, lane: Lane, asked: Asked, targetId: number, input: { llm: boolean; repeats: number; partTopK: number }): Promise<Judged> {
  const firstStage = embeddingStage(lane.stage);
  const hasLlm = lane.stage.steps.some((step) => step.type === "llm");
  if (firstStage.steps.length === 0 && !input.llm) return { embedding: null, llm: null, parts: [], selected: false, others: [], undecided: "llm-required" };
  const nameOf = (id: number) => lane.candidates.find((researcher) => researcher.id === id)?.name ?? String(id);
  const union = (selections: Selection<Researcher>[]) => new Set(selections.flatMap((selection) => selection.selected.map((researcher) => researcher.id)));

  // 임베딩 단계(통째 + 하위 질문). LLM 을 돌릴 때도 깔때기의 임베딩 칸을 채우려고 돈다.
  let embedding: RoutingFunnel["embedding"] = null;
  let parts: Judged["parts"] = asked.slice(1).map((entry) => ({ asked: entry.text, selected: false, embedding: null }));
  let stageIds = new Set<number>();
  if (firstStage.steps.length > 0) {
    const selections = await Promise.all(asked.map((entry, index) => selectors.runLane(lane, entry.env, index === 0 ? { stage: firstStage } : { stage: firstStage, part: { topK: input.partTopK } })));
    embedding = embeddingOf(selections[0], firstStage, lane, targetId);
    // 하위 질문 판정은 parts 가 켜진 단계만 돈다(파이프라인의 part 규칙). 점수 규칙도 그 단계들에서 고른다.
    const partStage: StageConfig = { steps: firstStage.steps.filter((step) => step.parts) };
    parts = selections.slice(1).map((selection, index) => {
      const verdict = embeddingOf(selection, partStage, lane, targetId);
      return { asked: asked[index + 1].text, selected: selection.selected.some((researcher) => researcher.id === targetId), embedding: verdict && { score: verdict.score, rank: verdict.rank, passed: verdict.passed, reason: verdict.reason } };
    });
    stageIds = union(selections);
  }
  if (!input.llm || !hasLlm) {
    return { embedding, llm: input.llm ? { runs: 0, selected: 0, split: false, note: "no-llm-step" } : null, parts, selected: stageIds.has(targetId), others: [...stageIds].filter((id) => id !== targetId).map(nameOf) };
  }
  let hits = 0;
  const runIds: Set<number>[] = [];
  const partHits = parts.map(() => 0);
  for (let run = 0; run < input.repeats; run += 1) {
    const selections = await Promise.all(asked.map((entry, index) => selectors.runLane(lane, entry.env, index === 0 ? {} : { part: { topK: input.partTopK } })));
    const ids = union(selections);
    runIds.push(ids);
    if (ids.has(targetId)) hits += 1;
    selections.slice(1).forEach((selection, index) => {
      if (selection.selected.some((researcher) => researcher.id === targetId)) partHits[index] = (partHits[index] ?? 0) + 1;
    });
  }
  const others = majorityIds(runIds, input.repeats).filter((id) => id !== targetId).map(nameOf);
  parts = parts.map((part, index) => ({ ...part, selected: (partHits[index] ?? 0) * 2 > input.repeats }));
  return { embedding, llm: { runs: input.repeats, selected: hits, split: hits > 0 && hits < input.repeats }, parts, selected: hits * 2 > input.repeats, others };
}

/**
 * 질의마다 깔때기(후보 → 임베딩 → LLM → 수집)와 저장된 상태의 기준 판정(baseline)을 만든다. 질의 사이에서 취소 신호를 확인한다.
 * 질의 분해는 실제 라우팅과 같은 split 설정을 쓴다. 단 LLM 분해(method llm)는 LLM 단계를 돌리는 점검에서만 하고, 임베딩만의 점검에서는
 * 통째 질의만 판정하고 partsSkipped 를 남긴다. 모델 호출은 deps.model 을 지난다(작업이면 실행에 바인딩된 것).
 */
export async function evaluateQueries(deps: Deps, ports: CheckPorts, input: EvaluateInput): Promise<Evaluation> {
  const { plan } = input;
  const [routing, config] = await Promise.all([ports.routing(), ports.config()]);
  const selectors = createSelectors(deps.pool, deps.model, { config: async () => config, routing: async () => routing, researcherVectors: createDraftVectors(deps) });
  const target = plan.lane.candidates.find((researcher) => researcher.id === plan.targetId);
  const llm = input.stages.includes("llm");
  const skipSplit = !llm && config.split.method === "llm";
  const group = plan.lane.kind === "group" ? plan.lane.name : (routing.groups.find((entry) => entry.id === plan.lane.groupId)?.name ?? plan.lane.name);
  const rowOf = (query: CheckQuery, lane: Lane, judged: Judged, collected: RoutingFunnel["collect"]): RoutingCheckRow => ({
    query,
    group,
    router: lane.router,
    funnel: {
      candidates: lane.candidates.length,
      embedding: judged.embedding,
      llm: judged.llm,
      collect: collected,
      ...(judged.parts.length > 0 ? { parts: judged.parts } : {}),
      ...(skipSplit ? { partsSkipped: "llm-split" as const } : {})
    },
    selected: judged.selected,
    correct: judged.undecided ? false : query.expect === "select" ? judged.selected : !judged.selected,
    selectedOthers: judged.others,
    ...(judged.undecided ? { undecided: judged.undecided } : {})
  });
  const rows: RoutingCheckRow[] = [];
  const baselineRows: RoutingCheckRow[] = [];
  for (const [index, query] of input.queries.entries()) {
    if (input.signal?.aborted) throw input.signal.reason ?? new Error("aborted");
    const texts = skipSplit ? [query.text] : await selectors.split(query.text);
    const asked: Asked = [query.text, ...(texts.length > 1 ? texts : [])].map((text) => ({ text, env: selectors.researcherEnv(text) }));
    const judged = await judge(selectors, plan.lane, asked, plan.targetId, { llm, repeats: input.repeats, partTopK: config.split.partTopK });
    let collected: RoutingFunnel["collect"] = null;
    if (input.stages.includes("collect") && judged.selected && target) {
      try {
        const materials = await ports.collect(deps, target, query.text);
        const scores = materials.map((material) => material.score).filter((score): score is number => typeof score === "number");
        collected = { materials: materials.length, topScore: scores.length > 0 ? Math.max(...scores) : null };
      } catch (error) {
        if (isRunAborted(error) || input.signal?.aborted) throw error;
        collected = { materials: 0, topScore: null, error: (error instanceof Error ? error.message : String(error)).slice(0, 200) };
      }
    }
    rows.push(rowOf(query, plan.lane, judged, collected));
    if (input.baseline) {
      // 초안 갈래 = 기준 갈래(라우팅상 같음)면 같은 판정을 그대로 쓴다: 다시 물으면 LLM 비결정성만 「빼앗기」로 잡힌다.
      // 다르면 같은 물음(같은 질의 임베딩)으로 초안과 같은 반복 횟수 · 과반 규칙으로 판정한다.
      const base = plan.baseSame ? judged : await judge(selectors, plan.baseLane, asked, plan.targetId, { llm, repeats: input.repeats, partTopK: config.split.partTopK });
      baselineRows.push(rowOf(query, plan.baseLane, base, null));
    }
    await input.onProgress?.(index + 1);
  }
  return { rows, baselineRows: input.baseline ? baselineRows : null };
}
