// 분석 기록(담당 E): routing_findings CRUD. 작성자에게 보이는 자료이며 설명을 자동으로 바꾸지 않는다.
// 에이전트 세션 · 스크립트도 관리 API(POST /routing-findings)로 올린다. 기존 보고서의 관측을 옮기는 예: test/20261127/routing-findings-seed.mjs.
import type pg from "pg";
import type { FindingStatus, FindingTargetKind, RoutingFinding, RoutingFindingInput, RoutingFindingPatch } from "dualcontext_domain/common";

type Row = { id: number; target_kind: FindingTargetKind; target_id: number; observation: string; evidence: RoutingFinding["evidence"]; settings: Record<string, unknown> | null; author: string; status: FindingStatus; created_at: Date | string; updated_at: Date | string };

const columns = "id, target_kind, target_id, observation, evidence, settings, author, status, created_at, updated_at";
const iso = (value: Date | string) => (value instanceof Date ? value.toISOString() : value);
const toFinding = (row: Row): RoutingFinding => ({
  id: row.id,
  target: { kind: row.target_kind, id: row.target_id },
  observation: row.observation,
  evidence: { runIds: row.evidence?.runIds ?? [], queries: row.evidence?.queries ?? [], reports: row.evidence?.reports ?? [] },
  settings: row.settings,
  author: row.author,
  status: row.status,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at)
});

export async function listFindings(pool: pg.Pool, filter: { targetKind?: FindingTargetKind; targetId?: number; status?: FindingStatus }): Promise<RoutingFinding[]> {
  const { rows } = await pool.query<Row>(
    `select ${columns} from routing_findings
      where ($1::text is null or target_kind = $1) and ($2::int is null or target_id = $2) and ($3::text is null or status = $3)
      order by id desc`,
    [filter.targetKind ?? null, filter.targetId ?? null, filter.status ?? null]
  );
  return rows.map(toFinding);
}

export async function createFinding(pool: pg.Pool, input: RoutingFindingInput): Promise<RoutingFinding> {
  const { rows } = await pool.query<Row>(
    `insert into routing_findings (target_kind, target_id, observation, evidence, settings, author, status) values ($1, $2, $3, $4, $5, $6, $7) returning ${columns}`,
    [input.target.kind, input.target.id, input.observation, JSON.stringify(input.evidence), input.settings === null ? null : JSON.stringify(input.settings), input.author, input.status]
  );
  return toFinding(rows[0]);
}

export async function updateFinding(pool: pg.Pool, id: number, patch: RoutingFindingPatch): Promise<RoutingFinding | null> {
  const { rows } = await pool.query<Row>(
    `update routing_findings set observation = coalesce($2, observation), evidence = coalesce($3::jsonb, evidence), status = coalesce($4, status), author = coalesce($5, author), updated_at = now()
      where id = $1 returning ${columns}`,
    [id, patch.observation ?? null, patch.evidence ? JSON.stringify(patch.evidence) : null, patch.status ?? null, patch.author ?? null]
  );
  return rows[0] ? toFinding(rows[0]) : null;
}

export async function deleteFinding(pool: pg.Pool, id: number): Promise<boolean> {
  return ((await pool.query(`delete from routing_findings where id = $1`, [id])).rowCount ?? 0) > 0;
}
