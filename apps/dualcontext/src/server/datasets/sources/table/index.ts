// 기존 테이블 출처(담당 C): 고정 컬럼 형태(id, source_id, title, body, embedding vector(N), embedding_mrl vector(M)?)의 public 테이블.
// 차원은 DB(pg_attribute 의 atttypmod)에서 읽는다. 빌드 테이블(ds_u*_b*)과 시스템 테이블은 목록에서 뺀다.
// 테이블 이름은 카탈로그에서 읽은 값만 따옴표로 감싸 쓴다(사용자 글을 SQL 에 이어 붙이지 않는다).
import type { DatasetTableInfo } from "dualcontext_domain/common";
import { withStatementTimeout } from "../../../collect/timeout/index.js";
import { isServiceTable } from "../../../db/service-tables.js";
import type { DatasetContext } from "../../types.js";
import { SourceError } from "../errors/index.js";
import { shapeSql } from "./shape.js";

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function describeAll(ctx: DatasetContext, table: string | null): Promise<DatasetTableInfo[]> {
  return withStatementTimeout(ctx.pool, async (client) => {
    const { rows } = await client.query<{ table: string; dimensions: number; mrl: number | null }>(shapeSql, [table]);
    const out: DatasetTableInfo[] = [];
    for (const row of rows) {
      // 서비스 자체 테이블은 고정 형태여도(지금은 없다) 출처가 될 수 없다.
      if (isServiceTable(row.table)) continue;
      const { rows: counted } = await client.query<{ n: string }>(`select count(*)::text as n from public.${quoted(row.table)}`);
      out.push({ table: row.table, rows: Number(counted[0]?.n ?? 0), dimensions: row.dimensions, mrlDimensions: row.mrl ?? null });
    }
    return out;
  });
}

/** `GET /dataset-tables` */
export async function listTables(ctx: DatasetContext): Promise<DatasetTableInfo[]> {
  return describeAll(ctx, null);
}

/** 한 테이블의 형태 검사 + 차원 · 행 수. 고정 형태가 아니면 오류. */
export async function describeTable(ctx: DatasetContext, table: string): Promise<DatasetTableInfo> {
  if (typeof table !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(table)) throw new SourceError("invalid-name", 400, "table name must be a plain identifier");
  if (/^ds_u[0-9]+_b[0-9]+$/.test(table)) throw new SourceError("not-fixed-shape", 400, "build tables cannot be used as a table source");
  if (isServiceTable(table)) throw new SourceError("not-fixed-shape", 400, "the service's own tables cannot be used as a table source");
  const [info] = await describeAll(ctx, table);
  if (info === undefined) throw new SourceError("not-fixed-shape", 404, `table ${table} does not exist or does not have the fixed column shape`);
  return info;
}
