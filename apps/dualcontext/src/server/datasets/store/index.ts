// 빌드 테이블(담당 D): `ds_u<데이터셋>_b<빌드>` 를 서버가 만들고 컬럼 이름은 고정한다. 이름은 서버 id 로만 만든다.
// 컬럼: id, source_id, doc_id, chunk_index, title, body, token_count, content_hash, embedding vector(N), embedding_mrl vector(M)
// (MRL 을 쓰지 않으면 embedding_mrl 은 차원 없는 vector 컬럼으로 두고 늘 null 이다).
// HNSW 는 적재가 끝난 뒤 만든다(MRL 이 있으면 embedding_mrl, 없으면 embedding. 둘 다 2,000 차원 이하).
// 테이블은 현재 스키마(search_path 의 첫 스키마, 운영은 public)에 둔다. 지우기는 빌드 테이블 이름 형태만 허용한다:
// 기존 테이블 출처(ds_legal_terms 같은 옛 테이블)는 데이터셋을 지워도 · 빌드가 밀려나도 절대 지우지 않는다.
import type pg from "pg";
import { maxIndexedDimensions } from "dualcontext_domain/common";
import { isServiceTable } from "../../db/service-tables.js";
import type { DatasetChunk } from "../types.js";

/** 서버가 만든 빌드 테이블 이름. 이 형태가 아닌 테이블은 지우지 않는다. */
export const buildTablePattern = /^ds_u\d+_b\d+$/;
/** 기존 테이블 출처가 될 수 있는 이름(식별자 형태). */
const identifier = /^[a-z_][a-z0-9_]*$/;
/** pgvector `vector` 의 최대 차원. */
const maxVectorDimensions = 16000;

export const isBuildTable = (table: string): boolean => buildTablePattern.test(table);

export function buildTableName(datasetId: number, buildId: number): string {
  if (!Number.isInteger(datasetId) || datasetId < 1 || !Number.isInteger(buildId) || buildId < 1) throw new Error("dataset and build ids must be positive integers");
  return `ds_u${datasetId}_b${buildId}`;
}

const assertBuildTable = (table: string) => {
  if (!isBuildTable(table)) throw new Error(`not a build table: ${table}`);
};

export async function createBuildTable(pool: pg.Pool, table: string, dimensions: number, mrlDimensions: number | null): Promise<void> {
  assertBuildTable(table);
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > maxVectorDimensions) throw new Error(`dimensions must be an integer from 1 to ${maxVectorDimensions}`);
  if (mrlDimensions !== null && (!Number.isInteger(mrlDimensions) || mrlDimensions < 1 || mrlDimensions > dimensions || mrlDimensions > maxIndexedDimensions)) {
    throw new Error(`mrlDimensions must be an integer from 1 to min(dimensions, ${maxIndexedDimensions})`);
  }
  if (mrlDimensions === null && dimensions > maxIndexedDimensions) throw new Error(`dimensions above ${maxIndexedDimensions} need MRL dimensions (HNSW limit)`);
  await pool.query(
    `create table if not exists "${table}" (
       id bigserial primary key,
       source_id text not null default '',
       doc_id text not null,
       chunk_index integer not null,
       title text not null,
       body text not null,
       token_count integer not null,
       content_hash text not null,
       embedding vector(${dimensions}) not null,
       embedding_mrl ${mrlDimensions === null ? "vector" : `vector(${mrlDimensions}) not null`},
       unique (doc_id, chunk_index)
     )`
  );
}

const literal = (vector: number[]) => `[${vector.join(",")}]`;

/** 한 배치를 한 문장(= 한 트랜잭션)으로 넣는다. (doc_id, chunk_index) 가 이미 있으면 건너뛴다(재개). 넣은 행 수를 돌려준다. */
export async function insertChunks(pool: pg.Pool, table: string, rows: { chunk: DatasetChunk; embedding: number[]; mrl: number[] | null }[]): Promise<number> {
  assertBuildTable(table);
  if (rows.length === 0) return 0;
  const column = <T>(pick: (row: (typeof rows)[number]) => T) => rows.map(pick);
  const result = await pool.query(
    `insert into "${table}" (source_id, doc_id, chunk_index, title, body, token_count, content_hash, embedding, embedding_mrl)
     select s, d, c, t, b, k, h, e::vector, m::vector
       from unnest($1::text[], $2::text[], $3::int[], $4::text[], $5::text[], $6::int[], $7::text[], $8::text[], $9::text[]) as u(s, d, c, t, b, k, h, e, m)
     on conflict (doc_id, chunk_index) do nothing`,
    [
      column((row) => row.chunk.sourceId),
      column((row) => row.chunk.docId),
      column((row) => row.chunk.chunkIndex),
      column((row) => row.chunk.title),
      column((row) => row.chunk.body),
      column((row) => row.chunk.tokenCount),
      column((row) => row.chunk.contentHash),
      column((row) => literal(row.embedding)),
      column((row) => (row.mrl ? literal(row.mrl) : null))
    ]
  );
  return result.rowCount ?? 0;
}

/** pgvector 의 텍스트 표기(`[1,2,3]`)를 숫자 배열로. */
export const parseVector = (text: string): number[] => JSON.parse(text) as number[];

export const reuseKey = (docId: string, chunkIndex: number) => `${docId}\u0000${chunkIndex}`;

/**
 * 다시 동기화: 이전 빌드 테이블에서 (doc_id, chunk_index, content_hash) 가 같은 청크의 벡터를 찾는다. 키 = `${docId}\u0000${chunkIndex}`.
 * 이전 테이블이 빌드 테이블이 아니면(기존 테이블 출처) 빈 결과다. 같은 청킹 · 임베딩 설정인지는 호출자(build)가 확인한다.
 */
export async function reusableVectors(pool: pg.Pool, previousTable: string, chunks: DatasetChunk[]): Promise<Map<string, { embedding: number[]; mrl: number[] | null }>> {
  const found = new Map<string, { embedding: number[]; mrl: number[] | null }>();
  if (!isBuildTable(previousTable) || chunks.length === 0) return found;
  const { rows } = await pool.query<{ doc_id: string; chunk_index: number; embedding: string; embedding_mrl: string | null }>(
    `select p.doc_id, p.chunk_index, p.embedding::text as embedding, p.embedding_mrl::text as embedding_mrl
       from "${previousTable}" p
       join unnest($1::text[], $2::int[], $3::text[]) as u(d, c, h) on p.doc_id = u.d and p.chunk_index = u.c and p.content_hash = u.h`,
    [chunks.map((chunk) => chunk.docId), chunks.map((chunk) => chunk.chunkIndex), chunks.map((chunk) => chunk.contentHash)]
  );
  for (const row of rows) found.set(reuseKey(row.doc_id, row.chunk_index), { embedding: parseVector(row.embedding), mrl: row.embedding_mrl === null ? null : parseVector(row.embedding_mrl) });
  return found;
}

/** 행 수(빌드 · 기존 테이블 모두). */
export async function countRows(pool: pg.Pool, table: string): Promise<number> {
  if (!identifier.test(table)) throw new Error(`invalid table name: ${table}`);
  const { rows } = await pool.query<{ count: string }>(`select count(*) as count from "${table}"`);
  return Number(rows[0]?.count ?? 0);
}

/** 임베딩이 채워진 행이 하나라도 있는지(준비 상태 판정: 행 0개 활성 빌드는 empty). limit 1 이라 큰 테이블에서도 싸다. */
export async function hasEmbeddedRow(pool: pg.Pool, table: string): Promise<boolean> {
  if (!identifier.test(table)) throw new Error(`invalid table name: ${table}`);
  const { rows } = await pool.query(`select 1 from "${table}" where embedding is not null limit 1`);
  return rows.length > 0;
}

/** 행 수가 limit 를 넘는지만 본다(큰 테이블에서 count(*) 전체를 돌지 않는다). limit + 1 이상이면 limit + 1 을 돌려준다. */
export async function countRowsUpTo(pool: pg.Pool, table: string, limit: number): Promise<number> {
  if (!identifier.test(table)) throw new Error(`invalid table name: ${table}`);
  const { rows } = await pool.query<{ count: string }>(`select count(*) as count from (select 1 from "${table}" limit $1) s`, [limit + 1]);
  return Number(rows[0]?.count ?? 0);
}

export async function createVectorIndex(pool: pg.Pool, table: string, column: "embedding" | "embedding_mrl"): Promise<void> {
  assertBuildTable(table);
  await pool.query(`create index if not exists "${table}_${column}_hnsw" on "${table}" using hnsw ("${column}" vector_cosine_ops)`);
}

/** 빌드 테이블만 지운다. 다른 이름(기존 테이블)은 오류 없이 무시하고 false 를 돌려준다. */
export async function dropBuildTable(pool: pg.Pool, table: string): Promise<boolean> {
  if (!isBuildTable(table)) return false;
  await pool.query(`drop table if exists "${table}"`);
  return true;
}

/**
 * 기존 테이블 출처의 형태: id, source_id, title, body, embedding vector(N), embedding_mrl vector(M)(선택) 이 현재 스키마에 있다.
 * 형태가 아니면 null. 빌드 테이블(ds_u*_b*)도 같은 컬럼을 가지므로 호출자가 이름으로 거른다.
 */
export async function describeVectorTable(pool: pg.Pool, table: string): Promise<{ table: string; rows: number; dimensions: number; mrlDimensions: number | null } | null> {
  // 서비스 자체 테이블(설정 · 비밀)은 형태와 무관하게 출처가 될 수 없다.
  if (!identifier.test(table) || isServiceTable(table)) return null;
  const { rows } = await pool.query<{ name: string; type: string }>(
    `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type
       from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = current_schema() and c.relname = $1 and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped`,
    [table]
  );
  const types = new Map(rows.map((row) => [row.name, row.type]));
  const dims = (type: string | undefined) => {
    const match = /^vector\((\d+)\)$/.exec(type ?? "");
    return match ? Number(match[1]) : null;
  };
  const dimensions = dims(types.get("embedding"));
  const textual = (name: string) => ["text", "character varying"].some((kind) => (types.get(name) ?? "").startsWith(kind));
  if (!["integer", "bigint"].includes(types.get("id") ?? "") || !textual("source_id") || !textual("title") || !textual("body") || dimensions === null) return null;
  const mrlDimensions = types.has("embedding_mrl") ? dims(types.get("embedding_mrl")) : null;
  if (types.has("embedding_mrl") && mrlDimensions === null) return null;
  return { table, rows: await countRows(pool, table), dimensions, mrlDimensions };
}

/** 현재 스키마의 테이블 이름 중 pattern 에 맞는 것(빌드 테이블 제외). */
export async function listTableNames(pool: pg.Pool, pattern: RegExp): Promise<string[]> {
  const { rows } = await pool.query<{ name: string }>(
    `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = current_schema() and c.relkind = 'r' order by c.relname`
  );
  return rows.map((row) => row.name).filter((name) => pattern.test(name) && !isBuildTable(name));
}
