// 실행 로그(augment_runs · 계획 아이템 노드)에서 한 조사원의 점검 질의 후보를 고른다. 작성자가 라벨을 단다.
import type pg from "pg";
import type { AugmentPair, PlanItem, RoutingQueryCandidate, RoutingTrace, StageConfig } from "dualcontext_domain/common";
import { itemQuery } from "../../../plan/ports/index.js";
import { readRouting } from "../../../routing/groups/index.js";

/** 기준값 근처: 대상 조사원의 점수가 통과 기준보다 이만큼 이하로 모자라 탈락한 질의. */
export const nearThresholdGap = 0.05;
/** 살펴보는 실행 수(로그 보관 상한과 같다). */
const scannedRuns = 500;
const reasonOrder: RoutingQueryCandidate["reason"][] = ["no-researcher", "no-material", "near-threshold"];

type Observed = { runId: number; createdAt: string; query: string; routing: RoutingTrace | null; pairs: AugmentPair[]; planItem: boolean };

/**
 * 후보 판정(순수). 조사원 0개(no-researcher) → 대상 조사원이 선택됐지만 자료 0개(no-material) →
 * 대상이 탈락했고 점수가 통과 기준(max(minScore, 갈래 1위 - margin))보다 nearThresholdGap 이하로 모자람(near-threshold).
 * lane: 대상과 같은 갈래의 조사원 이름(1위 점수를 같은 갈래 안에서 잰다). rule: 그 갈래의 첫 임베딩 단계(없으면 near-threshold 판정 없음).
 */
export function candidateOf(observed: Observed, target: string, lane: Set<string>, rule: { minScore: number; margin: number } | null): RoutingQueryCandidate | null {
  const scores = observed.routing?.researchers ?? [];
  const selected = [...new Set([...scores.filter((entry) => entry.selected).map((entry) => entry.name), ...observed.pairs.map((pair) => pair.researcher)])];
  const base = { runId: observed.runId, createdAt: observed.createdAt, query: observed.query, selected, planItem: observed.planItem };
  if (selected.length === 0) return { ...base, reason: "no-researcher" };
  const own = observed.pairs.filter((pair) => pair.researcher === target);
  if (own.length > 0 && own.every((pair) => pair.materialCount === 0)) return { ...base, reason: "no-material" };
  if (selected.includes(target) || !rule) return null;
  const score = scores.find((entry) => entry.name === target)?.score;
  if (score === undefined) return null;
  const top = Math.max(...scores.filter((entry) => lane.has(entry.name)).map((entry) => entry.score), score);
  const threshold = Math.max(rule.minScore, top - rule.margin);
  return score < threshold && threshold - score <= nearThresholdGap ? { ...base, reason: "near-threshold", score, threshold } : null;
}

/** 실행 로그(augment_runs)에서 후보: 조사원 0개 · 대상 조사원 자료 0개 · 기준값 근처 탈락. 계획 아이템 질의는 planItem 으로 구분한다. */
export async function queryCandidates(pool: pg.Pool, researcherId: number, limit: number): Promise<RoutingQueryCandidate[]> {
  const { rows: found } = await pool.query<{ name: string; group_id: number; router: StageConfig | null }>(`select name, group_id, router from researchers where id = $1`, [researcherId]);
  const researcher = found[0];
  if (!researcher) return [];
  const [routing, { rows: members }, { rows: labeled }, { rows: runs }, { rows: items }] = await Promise.all([
    readRouting(pool),
    pool.query<{ name: string }>(`select name from researchers where group_id = $1 and router is null and enabled`, [researcher.group_id]),
    pool.query<{ text: string }>(`select text from routing_queries where researcher_id = $1`, [researcherId]),
    pool.query<{ id: number; created_at: Date; query: string; routing: RoutingTrace | null; pairs: AugmentPair[] }>(
      `select id, created_at, query, routing, pairs from augment_runs where status = 'ok' and coalesce(researcher_routing, '') <> 'plan' order by id desc limit $1`,
      [scannedRuns]
    ),
    pool.query<{ run_id: number; created_at: Date; key: string; augment: { routing: RoutingTrace; pairs: AugmentPair[] } | null; items: PlanItem[] | null }>(
      `select n.run_id, r.created_at, n.key, n.detail -> 'augment' as augment, r.plan -> 'items' as items
         from augment_run_nodes n join augment_runs r on r.id = n.run_id
        where n.key like 'item:%' and r.status = 'ok' and r.id in (select id from augment_runs order by id desc limit $1)
        order by n.run_id desc, n.key`,
      [scannedRuns]
    )
  ]);
  const stage = researcher.router ?? routing.routers.find((entry) => entry.id === routing.groups.find((group) => group.id === researcher.group_id)?.routerId)?.stage;
  const first = stage?.steps.find((step) => step.type === "embedding");
  const rule = first && first.type === "embedding" ? { minScore: first.minScore, margin: first.margin } : null;
  const lane = new Set(researcher.router ? [researcher.name] : members.map((member) => member.name));
  const observed: Observed[] = [
    ...runs.map((run) => ({ runId: run.id, createdAt: run.created_at.toISOString(), query: run.query, routing: run.routing, pairs: run.pairs ?? [], planItem: false })),
    ...items.flatMap((row) => {
      const item = row.items?.find((entry) => `item:${entry.id}` === row.key);
      if (!item || !row.augment) return [];
      return [{ runId: row.run_id, createdAt: row.created_at.toISOString(), query: itemQuery(item), routing: row.augment.routing, pairs: row.augment.pairs ?? [], planItem: true }];
    })
  ];
  const skip = new Set(labeled.map((row) => row.text));
  const picked = new Map<string, RoutingQueryCandidate>();
  for (const entry of observed) {
    if (skip.has(entry.query) || picked.has(entry.query)) continue;
    const candidate = candidateOf(entry, researcher.name, lane, rule);
    if (candidate) picked.set(entry.query, candidate);
  }
  return [...picked.values()].sort((a, b) => reasonOrder.indexOf(a.reason) - reasonOrder.indexOf(b.reason) || b.runId - a.runId).slice(0, limit);
}
