import type pg from "pg";
import type { ResearcherGroup, RouterInstance } from "dualcontext_domain/common";
import { defaultResearcherStage } from "../config/index.js";
import { stageSchema } from "../config/schema.js";

/** 기본 그룹(옛 「전역 라우터」)과 그 라우터의 id. 지울 수 없고, 소속을 지정하지 않은 조사원이 들어간다. */
export const defaultGroupId = 1;

/** 조사원 선택에 필요한 그룹과 라우터 인스턴스. 그룹은 id 순서이고 첫 그룹이 기본 그룹이다. */
export type Routing = { groups: ResearcherGroup[]; routers: RouterInstance[] };

export async function readRouting(pool: pg.Pool): Promise<Routing> {
  const [groups, routers] = await Promise.all([
    pool.query<ResearcherGroup>(`select id, name, description, router_id as "routerId", procedure_router_id as "procedureRouterId" from researcher_groups order by id`),
    pool.query<{ id: number; name: string; stage: unknown }>(`select id, name, stage from routers order by id`)
  ]);
  return { groups: groups.rows, routers: routers.rows.map((row) => ({ id: row.id, name: row.name, stage: stageSchema.parse(row.stage) })) };
}

/**
 * 기본 그룹과 그 라우터가 없으면 만든다(그룹 도입 이전 배포의 전역 조사원 선택 단계를 그대로 첫 라우터로 옮긴다). 이미 있으면 건드리지 않는다.
 * 소속이 없는 조사원은 기본 그룹에 넣고, 이후 소속은 필수다(group_id NOT NULL, 기본값 1).
 */
export async function ensureRoutingDefaults(pool: pg.Pool) {
  const { rows: existing } = await pool.query<{ id: number }>(`select id from routers where id = $1`, [defaultGroupId]);
  if (existing.length === 0) {
    const { rows } = await pool.query<{ researcher: unknown }>(`select pipeline -> 'researcher' as researcher from router_config where id = 1`);
    const migrated = stageSchema.safeParse(rows[0]?.researcher);
    await pool.query(`insert into routers (id, name, stage) values ($1, '전역 라우터', $2) on conflict do nothing`, [defaultGroupId, JSON.stringify(migrated.success ? migrated.data : defaultResearcherStage())]);
  }
  await pool.query(`insert into researcher_groups (id, name, description, router_id) values ($1, '전역', '', $1) on conflict do nothing`, [defaultGroupId]);
  // 명시한 id 로 넣었으므로 직렬 번호가 그 뒤에서 이어지게 맞춘다.
  await pool.query(`select setval(pg_get_serial_sequence('routers', 'id'), (select max(id) from routers))`);
  await pool.query(`select setval(pg_get_serial_sequence('researcher_groups', 'id'), (select max(id) from researcher_groups))`);
  await pool.query(`update researchers set group_id = $1 where group_id is null`, [defaultGroupId]);
  await pool.query(`alter table researchers alter column group_id set default ${defaultGroupId}`);
  await pool.query(`alter table researchers alter column group_id set not null`);
}
