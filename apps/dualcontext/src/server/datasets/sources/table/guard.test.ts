import assert from "node:assert/strict";
import test from "node:test";
import { collectPgvector } from "../../../collect/pgvector/index.js";
import { serviceTables } from "../../../db/service-tables.js";
import { assertFixedShapeTable, LegacyTableRejected, legacyTableConfig, legacyTableProblem, shapeTtlMs } from "./guard.js";

/** 옛 프리셋 · 분야 스크립트가 저장하는 설정(정상 조사원). */
const preset = { table: "ds_legal_terms", vectorColumn: "embedding", reducedColumn: "embedding_mrl", reducedDim: 256, textColumn: "body", titleColumn: "title", idColumn: "source_id", topK: 3 };

test("옛 테이블 관문(글자): 정상 프리셋 설정은 그대로 통과한다", () => {
  assert.deepEqual(legacyTableConfig(preset, { needVector: true }), {
    table: "ds_legal_terms",
    vectorColumn: "embedding",
    textColumn: "body",
    titleColumn: "title",
    reducedColumn: "embedding_mrl",
    idColumn: "source_id"
  });
  assert.equal(legacyTableProblem(preset), null);
  assert.equal(legacyTableProblem({ table: "ds_x", vectorColumn: "embedding", textColumn: "body" }), null);
});

test("옛 테이블 관문(글자): 서비스 테이블 전부 · 빌드 테이블 · 고정 형태 밖 컬럼은 거부", () => {
  for (const table of serviceTables) assert.throws(() => legacyTableConfig({ ...preset, table }, { needVector: true }), LegacyTableRejected, table);
  assert.throws(() => legacyTableConfig({ ...preset, table: "ds_u3_b9" }, { needVector: true }), LegacyTableRejected);
  for (const [key, value] of [
    ["textColumn", "token"],
    ["textColumn", "embedding"],
    ["titleColumn", "api_key"],
    ["idColumn", "body"],
    ["vectorColumn", "embedding_mrl"],
    ["reducedColumn", "embedding"]
  ] as const) {
    assert.throws(() => legacyTableConfig({ ...preset, [key]: value }, { needVector: true }), LegacyTableRejected, `${key}=${value}`);
  }
  assert.throws(() => legacyTableConfig({ ...preset, table: 'x"; drop' }, { needVector: true }), /table must match/);
  assert.throws(() => legacyTableConfig({ table: "ds_x", textColumn: "body" }, { needVector: true }), /vectorColumn must match/);
  assert.match(legacyTableProblem({ ...preset, table: "hf_settings" }) ?? "", /belongs to the service/);
});

test("옛 테이블 관문(DB): 고정 형태면 통과하고 TTL 동안 카탈로그를 다시 보지 않는다, 없으면 missing, 있는데 형태가 아니면 거부", async () => {
  const seen: string[] = [];
  const shaped = new Set(["ds_good"]);
  const existing = new Set(["ds_good", "plain_table"]);
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      seen.push(sql.includes("pg_class") ? "shape" : "exists");
      if (sql.includes("pg_class")) return { rows: shaped.has(params[0] as string) ? [{ table: params[0], dimensions: 8, mrl: null }] : [] };
      return { rows: [{ found: existing.has(String(params[0]).replace(/^public\."|"$/g, "")) }] };
    }
  } as never;
  const now = 1_000_000;
  assert.equal(await assertFixedShapeTable(pool, "ds_good", now), "ok");
  assert.equal(await assertFixedShapeTable(pool, "ds_good", now + shapeTtlMs - 1), "ok");
  assert.deepEqual(seen, ["shape"], "TTL 안에서는 다시 묻지 않는다");
  assert.equal(await assertFixedShapeTable(pool, "ds_good", now + shapeTtlMs + 1), "ok");
  assert.deepEqual(seen, ["shape", "shape"], "TTL 이 지나면 다시 확인한다");
  assert.equal(await assertFixedShapeTable(pool, "ds_missing", now), "missing");
  await assert.rejects(assertFixedShapeTable(pool, "plain_table", now), LegacyTableRejected);
});

test("수집(collect/pgvector): 서비스 테이블 설정은 SQL · 임베딩 없이 거부, 고정 형태가 아닌 테이블은 행 SQL 전에 거부", async () => {
  const sqls: string[] = [];
  let embeds = 0;
  const model = { embed: async () => ((embeds += 1), [[0.1, 0.2]]) } as never;
  const pool = {
    query: async (sql: string) => {
      sqls.push(sql);
      return { rows: sql.includes("to_regclass") ? [{ found: true }] : [] };
    }
  } as never;
  await assert.rejects(collectPgvector(pool, model, { table: "hf_settings", vectorColumn: "embedding", textColumn: "token" }, "질의"), LegacyTableRejected);
  await assert.rejects(collectPgvector(pool, model, { table: "ai_server", vectorColumn: "embedding", textColumn: "body" }, "질의"), LegacyTableRejected);
  assert.equal(sqls.length, 0);
  assert.equal(embeds, 0);
  await assert.rejects(collectPgvector(pool, model, { table: "users_private", vectorColumn: "embedding", textColumn: "body" }, "질의"), LegacyTableRejected);
  assert.ok(sqls.every((sql) => !sql.includes('"public"."users_private"')), "행을 읽는 SQL 은 나가지 않는다");
});
