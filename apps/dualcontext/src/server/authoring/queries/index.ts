// 점검 질의(담당 E): routing_queries CRUD, 평가 세트 가져오기, 로그 라벨 → 질의 복사. 실행 로그 후보는 candidates/, 평가 세트 변환은 import/.
import type pg from "pg";
import type { RoutingQuery, RoutingQueryImportRequest, RoutingQueryInput, RoutingQueryPatch, RunLabelRequest } from "dualcontext_domain/common";

export { queryCandidates } from "./candidates/index.js";
export { fromRouteEvalSet, type RouteEvalEntry } from "./import/route-eval.js";

type Row = { id: number; researcher_id: number | null; text: string; kind: RoutingQuery["kind"]; purpose: RoutingQuery["purpose"]; expect: RoutingQuery["expect"]; expected_others: number[]; source: RoutingQuery["source"]; created_at: Date | string };

const columns = "id, researcher_id, text, kind, purpose, expect, expected_others, source, created_at";
const toQuery = (row: Row): RoutingQuery => ({
  id: row.id,
  researcherId: row.researcher_id,
  text: row.text,
  kind: row.kind,
  purpose: row.purpose,
  expect: row.expect,
  expectedOthers: row.expected_others ?? [],
  source: row.source ?? {},
  createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at
});

/** researcherId: 그 조사원의 세트, null: 공통 세트(무관 질의 등). includeCommon 이면 공통 세트를 함께. */
export async function listQueries(pool: pg.Pool, researcherId: number | null, options: { includeCommon: boolean }): Promise<RoutingQuery[]> {
  const { rows } =
    researcherId === null
      ? await pool.query<Row>(`select ${columns} from routing_queries where researcher_id is null order by id`)
      : await pool.query<Row>(`select ${columns} from routing_queries where researcher_id = $1 or ($2 and researcher_id is null) order by researcher_id nulls last, id`, [researcherId, options.includeCommon]);
  return rows.map(toQuery);
}

/** 한 문장으로 여러 개를 넣는다(입력 순서 = id 순서). */
export async function createQueries(pool: pg.Pool, inputs: RoutingQueryInput[]): Promise<RoutingQuery[]> {
  if (inputs.length === 0) return [];
  const records = inputs.map((input) => ({ researcher_id: input.researcherId, text: input.text.trim(), kind: input.kind, purpose: input.purpose, expect: input.expect, expected_others: input.expectedOthers, source: input.source }));
  const { rows } = await pool.query<Row>(
    `insert into routing_queries (researcher_id, text, kind, purpose, expect, expected_others, source)
     select (e ->> 'researcher_id')::int, e ->> 'text', e ->> 'kind', e ->> 'purpose', e ->> 'expect',
            array(select jsonb_array_elements_text(e -> 'expected_others')::int), e -> 'source'
       from jsonb_array_elements($1::jsonb) with ordinality as x(e, n)
      order by n
     returning ${columns}`,
    [JSON.stringify(records)]
  );
  return rows.map(toQuery).sort((a, b) => a.id - b.id);
}

export async function updateQuery(pool: pg.Pool, id: number, patch: RoutingQueryPatch): Promise<RoutingQuery | null> {
  const { rows } = await pool.query<Row>(
    `update routing_queries set text = coalesce($2, text), purpose = coalesce($3, purpose), expect = coalesce($4, expect), expected_others = coalesce($5, expected_others)
      where id = $1 returning ${columns}`,
    [id, patch.text?.trim() ?? null, patch.purpose ?? null, patch.expect ?? null, patch.expectedOthers ?? null]
  );
  return rows[0] ? toQuery(rows[0]) : null;
}

export async function deleteQuery(pool: pg.Pool, id: number): Promise<boolean> {
  return ((await pool.query(`delete from routing_queries where id = $1`, [id])).rowCount ?? 0) > 0;
}

/** 평가 세트(JSON) 가져오기: kind "imported", source { generator: "import", set }. 같은 세트(같은 조사원)에 이미 있는 글은 건너뛴다. */
export async function importQueries(pool: pg.Pool, request: RoutingQueryImportRequest): Promise<RoutingQuery[]> {
  const existing = new Set((await listQueries(pool, request.researcherId, { includeCommon: false })).map((query) => query.text));
  const seen = new Set<string>();
  const inputs: RoutingQueryInput[] = [];
  for (const item of request.items) {
    const text = item.text.trim();
    if (text === "" || existing.has(text) || seen.has(text)) continue;
    seen.add(text);
    inputs.push({ researcherId: request.researcherId, text, kind: "imported", purpose: item.purpose ?? "tune", expect: item.expect, expectedOthers: item.expectedOthers ?? [], source: { generator: "import", set: request.set } });
  }
  return createQueries(pool, inputs);
}

/**
 * 실행 로그의 라벨을 질의로 저장한다(질의 글 복사, kind "log", source.runId). 실행이나 조사원이 없으면 null.
 * query 를 주면(계획 모드의 아이템 질의) 그 글을 쓰고 planItem 을 표시한다.
 */
export async function labelFromRun(pool: pg.Pool, request: RunLabelRequest): Promise<RoutingQuery | null> {
  const [{ rows: runs }, { rows: researchers }] = await Promise.all([
    pool.query<{ query: string }>(`select query from augment_runs where id = $1`, [request.runId]),
    pool.query<{ id: number }>(`select id from researchers where id = $1`, [request.researcherId])
  ]);
  if (!runs[0] || !researchers[0]) return null;
  const text = request.query?.trim() || runs[0].query;
  const [created] = await createQueries(pool, [
    { researcherId: request.researcherId, text, kind: "log", purpose: request.purpose ?? "tune", expect: request.expect, expectedOthers: [], source: { generator: "log", runId: request.runId, planItem: text !== runs[0].query } }
  ]);
  return created;
}
