import { isRunAborted, throwIfAborted, type GapCheck, type PlanItem, type BudgetLimits } from "../../../common/index.js";
import { planCaps } from "../../budget/index.js";
import { gapsOf, judgeFacts, research } from "../assess/index.js";
import { computeWaves, type PlanGraph } from "../graph/index.js";
import type { ItemBuild, PlanCallRef, PlanPorts, Provided } from "../ports.js";
import { settleAll } from "../settle/index.js";
import type { StepRecorder } from "../steps/index.js";

/** 예산을 쓰는 실행의 상한 계산 재료. pendingTops = 앞으로 보강으로 늘 수 있는 최상위 아이템 수, output = 호출자가 고른 최종 출력 크기(토큰, 있으면 최상위가 나눠 갖는다). */
export type BuildBudget = { limits: BudgetLimits; pendingTops: number; output?: number };

type BuildPorts = Pick<PlanPorts, "build" | "prepare" | "assess" | "synthesize">;

/** 아이템이 needs 로 가리키는 사전 아이템 중 컨텍스트가 있는 것(needs 순서). */
export function providedItems(graph: PlanGraph, item: PlanItem): PlanItem[] {
  return item.needs.map((id) => graph.byId.get(id)).filter((need): need is PlanItem => !!need && need.status === "built" && need.context.trim() !== "");
}

/** 사전 아이템 중 컨텍스트가 있는 것만 provided 로 건넨다(needs 순서). */
export function providedFor(graph: PlanGraph, item: PlanItem): Provided[] {
  return providedItems(graph, item).map((need) => ({ name: need.name, context: need.context }));
}

/**
 * 아이템 하나의 컨텍스트를 빈틈 조사 절차로 만든다: 전제 확인 → 준비 → 점검 → (생략하면 작성 | 아니면 빈틈 조사).
 * 점검 · 작성의 실패는 조사로 되돌아간다. 취소는 삼키지 않고, 단계 경계마다 신호를 확인해 취소 뒤에는 다음 호출을 시작하지 않는다.
 * see apps/dualcontext/docs/gap-design.md
 */
async function buildOne(query: string, graph: PlanGraph, item: PlanItem, ports: BuildPorts, ref: PlanCallRef, gapCheck: GapCheck, signal?: AbortSignal): Promise<ItemBuild> {
  const draft = { name: item.name, description: item.description };
  const provided = providedFor(graph, item);
  const reinforce = item.reinforce;
  delete item.reinforce;
  delete item.assessment;
  if (gapCheck === "off") return ports.build(query, draft, provided, ref);

  let gaps: string[] = [];
  if (reinforce !== undefined) {
    item.assessment = research("reinforced");
    gaps = [reinforce];
  } else if (item.needs.length === 0) {
    item.assessment = research("no-needs");
  } else if (provided.length !== item.needs.length) {
    item.assessment = research("need-unbuilt");
  } else {
    // 준비는 개수 · 순서를 바꾸지 않으므로 번호가 사전 아이템 id 와 계속 맞는다.
    const prepared = ports.prepare(provided, ref);
    if (prepared.length !== provided.length || prepared.some((entry) => entry.context.trim() === "")) {
      item.assessment = research("need-unbuilt");
    } else {
      try {
        item.assessment = judgeFacts(await ports.assess(query, draft, prepared, ref), prepared, ref.provided ?? []);
      } catch (error) {
        if (isRunAborted(error)) throw error;
        item.assessment = research("assess-failed");
      }
      throwIfAborted(signal);
      if (gapCheck === "on" && item.assessment.decision === "skip") {
        try {
          const context = await ports.synthesize(query, draft, prepared, ref);
          if (context.trim() !== "") {
            item.assessment.outcome = "synthesized";
            return { context, pairs: [] };
          }
        } catch (error) {
          if (isRunAborted(error)) throw error;
        }
        item.assessment = { ...item.assessment, decision: "research", reason: "synthesize-failed" };
        throwIfAborted(signal);
      }
      gaps = gapsOf(item.assessment);
    }
  }
  item.assessment.outcome = "researched";
  // shadow 는 판정을 기록만 하고 조사 문장은 이전과 같다.
  return gapCheck === "on" && gaps.length > 0 ? ports.build(query, draft, provided, ref, gaps) : ports.build(query, draft, provided, ref);
}

/**
 * ids 아이템들을 위상 웨이브 순서로 만든다(같은 웨이브는 병렬). 실패는 그 아이템만 status=error 로 남기고,
 * 그 아이템에 의존하는 쪽은 그 컨텍스트 없이 진행한다.
 * @returns 실제 실행한 웨이브(trace.waves 에 이어 붙인다).
 * record 가 있으면 아이템마다 build 단계(웨이브 번호 · 건넨 사전 컨텍스트 · 상태 · 길이 · 빈틈 판정 요약)를 기록한다. round 는 기록에 붙는 라운드 번호다.
 * record.gapCheck 가 없으면 off 다.
 * see docs/plan.md#build
 */
export async function buildItems(
  query: string,
  graph: PlanGraph,
  ids: string[],
  ports: BuildPorts,
  now: () => number,
  onWave?: (wave: string[], index: number) => Promise<void>,
  record?: { rec: StepRecorder; round: number; gapCheck?: GapCheck; signal?: AbortSignal; budget?: BuildBudget }
): Promise<string[][]> {
  const waves = computeWaves(graph, ids);
  // 그래프를 다 펼친 뒤에 만들기 시작하므로, 이번에 만들 아이템의 상한을 만들기 전에 위에서 아래로 한 번에 정한다.
  const caps = record?.budget ? planCaps(graph.items, record.budget.limits, record.budget.pendingTops, record.budget.output) : undefined;
  for (const id of ids) {
    const item = graph.byId.get(id);
    const entry = caps?.get(id);
    if (item && entry) item.cap = entry.cap;
  }
  for (const [index, wave] of waves.entries()) {
    if (onWave) await onWave(wave, index);
    await settleAll(
      wave.map(async (id) => {
        const item = graph.byId.get(id) as PlanItem;
        const started = now();
        const provided = providedItems(graph, item);
        const entry = caps?.get(id);
        const ref = { round: record?.round ?? 0, item: item.id, provided: provided.map((need) => need.id), ...(entry ? { cap: entry.cap, share: entry.share, top: item.top, ask: `${item.name}: ${item.description}` } : {}) };
        try {
          const built = await buildOne(query, graph, item, ports, ref, record?.gapCheck ?? "off", record?.signal);
          item.context = typeof built?.context === "string" ? built.context : "";
          item.pairs = Array.isArray(built?.pairs) ? built.pairs : [];
          item.status = item.context.trim() === "" ? "empty" : "built";
        } catch (error) {
          if (isRunAborted(error)) throw error;
          item.status = "error";
          item.context = "";
          item.error = error instanceof Error ? error.message : String(error);
        }
        item.ms = now() - started;
        const judged = item.assessment;
        record?.rec.add({
          kind: "build",
          round: record.round,
          ms: item.ms,
          wave: index + 1,
          item: item.id,
          status: item.status,
          provided: provided.map((need) => ({ item: need.id, chars: need.context.length })),
          contextChars: item.context.length,
          ...(item.error !== undefined ? { error: item.error } : {}),
          ...(judged ? { assessment: { decision: judged.decision, reason: judged.reason, outcome: judged.outcome } } : {})
        });
      })
    );
  }
  return waves;
}
