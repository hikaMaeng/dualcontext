import { compositionOf, nodeKindOf, type CompositionReport, type CompositionRun, type CompositionSide, type RunBudgetRecord, type RunUsage } from "dualcontext_domain/common";
import type pg from "pg";

type Row = { id: number; query: string; status: string; mode: string | null; durationMs: number | null; usage: RunUsage | null; budget: RunBudgetRecord | null };

const columns = `id::int as id, query, status, settings->'plan'->>'mode' as mode, duration_ms as "durationMs", usage, budget`;

/** 실행 번호들의 토큰 구성 한쪽. 없거나 장부가 없는 번호는 missing 에 남긴다. 여러 실행이므로 노드는 종류(item · dedupe …)로 묶는다. */
export function compositionSide(ids: number[], rows: Row[]): CompositionSide {
  const found = rows.filter((row): row is Row & { usage: RunUsage } => row.usage !== null && ids.includes(row.id)).sort((a, b) => a.id - b.id);
  const runs: CompositionRun[] = found.map((row) => {
    const { generation } = compositionOf([{ usage: row.usage }]).chat;
    return { id: row.id, query: row.query, status: row.status, mode: row.mode ?? "classic", size: row.budget?.size ?? null, durationMs: row.durationMs, total: generation.input + generation.output, context: row.usage.context?.tokens ?? null };
  });
  const used = new Set(found.map((row) => row.id));
  return { composition: compositionOf(found, nodeKindOf), runs, missing: ids.filter((id) => !used.has(id)) };
}

/** a(필수)와 b(비교, 선택)의 구성. 실행 행은 한 번에 읽는다. */
export async function readComposition(pool: pg.Pool, a: number[], b: number[] | null): Promise<CompositionReport> {
  const { rows } = await pool.query<Row>(`select ${columns} from augment_runs where id = any($1::int[])`, [[...new Set([...a, ...(b ?? [])])]]);
  return { a: compositionSide(a, rows), b: b ? compositionSide(b, rows) : null };
}
