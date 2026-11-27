// 옛 테이블 조사원(pgvector + config.table)이 직접 읽는 테이블 · 컬럼의 관문. 수집(collect/pgvector, 점검의 수집 단계도 이 경로) ·
// 프로필 표본(authoring/profile/sources/table) · 조사원 저장 스키마(admin/researchers)가 함께 쓴다.
// 규칙(설정 글자만 보는 것): 이름은 식별자 형태, 빌드 테이블(ds_u*_b*) · 서비스 자체 테이블(db/service-tables) 거부,
//   컬럼은 고정 형태의 컬럼만(글 · 제목 = title|body|source_id, 번호 = id|source_id, 벡터 = embedding, 축소 = embedding_mrl).
// 규칙(DB 를 보는 것): 읽기 직전에 카탈로그로 고정 형태(shape.ts, 기존 테이블 출처와 같은 검사)를 확인한다.
// 그래서 hf_settings.token · ai_server 의 API 키 같은 값은 어떤 config 로도 SQL 에 닿지 않는다.
import type pg from "pg";
import { isServiceTable } from "../../../db/service-tables.js";
import { shapeSql } from "./shape.js";

const identifier = /^[a-z_][a-z0-9_]*$/;
const buildTable = /^ds_u[0-9]+_b[0-9]+$/;

/** 고정 형태 테이블에서 역할별로 고를 수 있는 컬럼. */
export const legacyColumns = {
  text: ["title", "body", "source_id"],
  id: ["id", "source_id"],
  vector: ["embedding"],
  reduced: ["embedding_mrl"]
} as const;

/** 관문이 거부한 설정(라우터는 400 으로 답한다). message 는 운영자용 영어. */
export class LegacyTableRejected extends Error {
  readonly code = "table-not-allowed";
  constructor(message: string) {
    super(message);
    this.name = "LegacyTableRejected";
  }
}

export type LegacyTableConfig = {
  table: string;
  vectorColumn: string | null;
  textColumn: string;
  titleColumn: string | null;
  reducedColumn: string | null;
  idColumn: string | null;
};

const named = (value: unknown, label: string): string => {
  // 식별자 형태가 아니면 SQL 에 넣지 않는다(옛 assertIdentifier 와 같은 문구: 호출자 · 시험이 이 문구에 기댄다).
  if (typeof value !== "string" || !identifier.test(value)) throw new Error(`${label} must match ${identifier}`);
  return value;
};

const column = (value: unknown, label: string, allowed: readonly string[]): string => {
  const name = named(value, label);
  if (!allowed.includes(name)) throw new LegacyTableRejected(`${label} must be one of the fixed-shape columns: ${allowed.join(", ")}`);
  return name;
};

const optional = (value: unknown, label: string, allowed: readonly string[]): string | null => (value === undefined || value === null || value === "" ? null : column(value, label, allowed));

/** 테이블 이름 규칙(글자만). */
export function assertLegacyTableName(value: unknown): string {
  const table = named(value, "table");
  if (buildTable.test(table)) throw new LegacyTableRejected("build tables cannot be read by a table researcher; use the dataset");
  if (isServiceTable(table)) throw new LegacyTableRejected(`table ${table} belongs to the service and cannot be read`);
  return table;
}

/** 설정 글자만 보는 검사. needVector 면 vectorColumn 이 있어야 한다(수집). 프로필 표본은 벡터를 읽지 않는다. */
export function legacyTableConfig(config: Record<string, unknown>, options: { needVector: boolean }): LegacyTableConfig {
  const table = assertLegacyTableName(config.table);
  return {
    table,
    vectorColumn: options.needVector ? column(config.vectorColumn, "vectorColumn", legacyColumns.vector) : optional(config.vectorColumn, "vectorColumn", legacyColumns.vector),
    textColumn: column(config.textColumn, "textColumn", legacyColumns.text),
    titleColumn: optional(config.titleColumn, "titleColumn", legacyColumns.text),
    reducedColumn: optional(config.reducedColumn, "reducedColumn", legacyColumns.reduced),
    idColumn: optional(config.idColumn, "idColumn", legacyColumns.id)
  };
}

/** 저장 스키마용: 문제가 있으면 문구, 없으면 null(zod superRefine 에서 쓴다). */
export function legacyTableProblem(config: Record<string, unknown>): string | null {
  try {
    legacyTableConfig(config, { needVector: true });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** 형태 확인 캐시 유지 시간 · 상한. */
export const shapeTtlMs = 60_000;
const maxCached = 256;

/**
 * 고정 형태를 통과한 테이블. 키 = 풀(WeakMap) → 테이블 이름, 범위 = 프로세스, 수명 = shapeTtlMs(만료 시각 값), 상한 = 풀마다 maxCached 개
 * (넘으면 가장 먼저 넣은 것부터 버린다), 비우는 쪽 = 이 모듈(만료 · 상한) · GC(풀이 사라지면). 통과한 것만 담는다: 실패는 다음 호출이 다시 본다.
 * 수집은 질의마다 이 관문을 지나므로 카탈로그 조회를 줄이려고 둔다.
 */
const passed = new WeakMap<object, Map<string, number>>();

/**
 * 테이블이 지금 고정 형태인지 DB 카탈로그로 확인한다. 없으면 "missing"(프로필은 no-data 로 다룬다), 형태가 아니면 LegacyTableRejected.
 * 이름 규칙(assertLegacyTableName)을 먼저 지난 이름만 넣는다.
 */
export async function assertFixedShapeTable(pool: Pick<pg.Pool, "query">, table: string, now: number = Date.now()): Promise<"ok" | "missing"> {
  let cache = passed.get(pool);
  const until = cache?.get(table);
  if (until !== undefined && until > now) return "ok";
  const { rows } = await pool.query<{ table: string }>(shapeSql, [table]);
  if (rows.some((row) => row.table === table)) {
    if (!cache) passed.set(pool, (cache = new Map()));
    cache.delete(table);
    cache.set(table, now + shapeTtlMs);
    while (cache.size > maxCached) cache.delete(cache.keys().next().value as string);
    return "ok";
  }
  const { rows: exists } = await pool.query<{ found: boolean }>("select to_regclass($1) is not null as found", [`public."${table}"`]);
  if (exists[0]?.found !== true) return "missing";
  throw new LegacyTableRejected(`table ${table} does not have the fixed column shape (id, source_id, title, body, embedding vector(N))`);
}
