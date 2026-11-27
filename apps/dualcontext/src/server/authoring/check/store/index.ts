// routing_checks 읽기 · 쓰기. 보존: 조사원(null = 새 초안 기록)당 최근 retainedChecksPerResearcher 개. 새 기록을 넣을 때 끝난 것 중 초과분을 지운다.
import type pg from "pg";
import { retainedChecksPerResearcher, type RoutingCheck, type RoutingCheckResult, type RoutingCheckSnapshot, type RoutingCheckStatus } from "dualcontext_domain/common";

type Row = {
  id: number;
  researcher_id: number | null;
  status: RoutingCheckStatus;
  progress_done: number;
  progress_total: number;
  snapshot: RoutingCheckSnapshot;
  result: RoutingCheckResult | null;
  error: string | null;
  created_at: Date | string;
  finished_at: Date | string | null;
};

const columns = "id, researcher_id, status, progress_done, progress_total, snapshot, result, error, created_at, finished_at";
const iso = (value: Date | string) => (value instanceof Date ? value.toISOString() : value);

/** 행 → RoutingCheck. stale 은 호출자가 지금 설정과 비교해 채운다(여기서는 false). */
const toCheck = (row: Row): RoutingCheck => ({
  id: row.id,
  researcherId: row.researcher_id,
  status: row.status,
  progress: { done: row.progress_done, total: row.progress_total },
  snapshot: row.snapshot,
  result: row.result,
  error: row.error,
  stale: false,
  createdAt: iso(row.created_at),
  finishedAt: row.finished_at === null ? null : iso(row.finished_at)
});

export async function insertCheck(pool: pg.Pool, researcherId: number | null, snapshot: RoutingCheckSnapshot, total: number): Promise<RoutingCheck> {
  const { rows } = await pool.query<Row>(`insert into routing_checks (researcher_id, status, progress_total, snapshot) values ($1, 'queued', $2, $3) returning ${columns}`, [researcherId, total, JSON.stringify(snapshot)]);
  await pool.query(
    `delete from routing_checks where researcher_id is not distinct from $1 and status not in ('queued', 'running')
       and id not in (select id from routing_checks where researcher_id is not distinct from $1 order by id desc limit $2)`,
    [researcherId, retainedChecksPerResearcher]
  );
  return toCheck(rows[0]);
}

export async function markRunning(pool: pg.Pool, id: number): Promise<void> {
  await pool.query(`update routing_checks set status = 'running' where id = $1 and status = 'queued'`, [id]);
}

export async function saveProgress(pool: pg.Pool, id: number, done: number): Promise<void> {
  await pool.query(`update routing_checks set progress_done = $2 where id = $1`, [id, done]);
}

export async function finishCheck(pool: pg.Pool, id: number, status: Exclude<RoutingCheckStatus, "queued" | "running">, result: RoutingCheckResult | null, error: string | null): Promise<void> {
  await pool.query(`update routing_checks set status = $2, result = $3, error = $4, finished_at = now() where id = $1 and status in ('queued', 'running')`, [id, status, result === null ? null : JSON.stringify(result), error]);
}

export async function readCheck(pool: pg.Pool, id: number): Promise<RoutingCheck | null> {
  const { rows } = await pool.query<Row>(`select ${columns} from routing_checks where id = $1`, [id]);
  return rows[0] ? toCheck(rows[0]) : null;
}

export async function listChecks(pool: pg.Pool, researcherId: number | null): Promise<RoutingCheck[]> {
  const { rows } = await pool.query<Row>(`select ${columns} from routing_checks where researcher_id is not distinct from $1 order by id desc limit $2`, [researcherId, retainedChecksPerResearcher]);
  return rows.map(toCheck);
}

/** 조사원(null 포함)마다 최근 retainedChecksPerResearcher 개만 남긴다(대기 · 진행 중은 지우지 않는다). 재시작 정리(recover)가 부른다. */
export async function pruneChecks(pool: pg.Pool): Promise<void> {
  await pool.query(
    `delete from routing_checks where status not in ('queued', 'running')
       and id in (select id from (select id, row_number() over (partition by researcher_id order by id desc) as n from routing_checks) ranked where n > $1)`,
    [retainedChecksPerResearcher]
  );
}

/** 서버가 다시 뜨면 이전 프로세스의 대기 · 진행 중 점검은 이어 갈 수 없다: 실패(interrupted)로 닫는다. */
export async function closeInterrupted(pool: pg.Pool): Promise<void> {
  await pool.query(`update routing_checks set status = 'failed', error = 'interrupted', finished_at = now() where status in ('queued', 'running')`);
}
