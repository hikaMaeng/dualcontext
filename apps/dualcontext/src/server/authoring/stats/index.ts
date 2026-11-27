// 운영 통계(담당 F): 실행 로그(augment_runs, 최근 500건 보존)의 routing · pairs 에서 조사원별 선택 수, 자료 0 비율, 기준값 근처 탈락 질의.
// 조사원은 이름으로 기록되므로 **지금 이름**으로 찾는다(이름을 바꾸기 전 실행은 잡히지 않는다). 계획 모드 실행의 임베딩 점수는 실행 행이 아니라
// 노드(augment_run_nodes)에 있어 근처 탈락에서 빠진다(선택 · 자료 수는 pairs 로 센다). 진행 중(running) 실행은 세지 않는다. 읽기만 한다.
import type pg from "pg";
import type { ResearcherOperationalStats, StageConfig } from "dualcontext_domain/common";
import { readRouting } from "../../routing/groups/index.js";
import { summarize, type StatsRow } from "./summarize.js";

export const defaultStatsRuns = 200;
export const maxStatsRuns = 500;

/** 조사원이 없다(404). */
export class ResearcherNotFound extends Error {}

/** 실행 행을 조사원 하나 기준으로 줄인다: 큰 pairs · materials 를 서버로 가져오지 않는다. */
export const statsSql = `
select r.id, r.created_at as "createdAt", r.query,
       ($2 = any(r.researcher_names)) as selected,
       coalesce((select sum(coalesce((p ->> 'materialCount')::int, 0))
                   from jsonb_array_elements(case when jsonb_typeof(r.pairs) = 'array' then r.pairs else '[]'::jsonb end) as p
                  where p ->> 'researcher' = $2), 0)::int as materials,
       (select (s ->> 'score')::float8
          from jsonb_array_elements(case when jsonb_typeof(r.routing -> 'researchers') = 'array' then r.routing -> 'researchers' else '[]'::jsonb end) as s
         where s ->> 'name' = $2 and jsonb_typeof(s -> 'score') = 'number' limit 1) as score,
       r.settings -> 'routing' as routing
  from augment_runs r
 where r.status <> 'running'
 order by r.id desc
 limit $1`;

export async function operationalStats(pool: pg.Pool, researcherId: number, runs: number): Promise<ResearcherOperationalStats> {
  const limit = Math.max(1, Math.min(maxStatsRuns, Math.floor(runs) || defaultStatsRuns));
  const { rows: found } = await pool.query<{ name: string; groupId: number; router: StageConfig | null }>(`select name, group_id as "groupId", router from researchers where id = $1`, [researcherId]);
  const researcher = found[0];
  if (!researcher) throw new ResearcherNotFound(`researcher ${researcherId} not found`);
  const [{ rows }, current] = await Promise.all([
    pool.query<Omit<StatsRow, "createdAt"> & { createdAt: Date | string }>(statsSql, [limit, researcher.name]),
    readRouting(pool)
  ]);
  const statsRows: StatsRow[] = rows.map((row) => ({ ...row, createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt), score: row.score === null ? null : Number(row.score) }));
  return summarize(researcherId, statsRows, { groupId: researcher.groupId, router: researcher.router ?? null }, current);
}
