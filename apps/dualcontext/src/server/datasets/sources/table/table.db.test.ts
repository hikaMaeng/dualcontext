// 실제 DB 시험: DUALCONTEXT_TEST_DATABASE_URL(일회용 pgvector 컨테이너 — public 스키마에 ds_* 시험 테이블을 만들고 지운다)이 있을 때만 돈다. 예:
//   docker run --rm -d --name dsC-pg -e POSTGRES_PASSWORD=pw -p 127.0.0.1:55743:5432 pgvector/pgvector:pg17
//   DUALCONTEXT_TEST_DATABASE_URL=postgres://postgres:pw@127.0.0.1:55743/postgres
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import pg from "pg";
import request from "supertest";
import type { DatasetContext } from "../../types.js";
import { datasetSourcesRouter } from "../../../admin/dataset-sources/index.js";
import { SourceError } from "../errors/index.js";
import { previewSource } from "../preview/index.js";
import { countDocuments } from "../read/index.js";
import { resolveRevision } from "../revision/index.js";
import { describeTable, listTables } from "./index.js";

const url = process.env.DUALCONTEXT_TEST_DATABASE_URL;

test("기존 테이블 출처(실제 DB): 고정 형태만 목록에, 차원은 atttypmod, 빌드 테이블 · 형태가 다른 테이블은 제외", { skip: url ? false : "DUALCONTEXT_TEST_DATABASE_URL 없음(일회용 pgvector 컨테이너로 실행)" }, async () => {
  const pool = new pg.Pool({ connectionString: url });
  const ctx = { pool } as unknown as DatasetContext;
  try {
    await pool.query("create extension if not exists vector");
    await pool.query(`drop table if exists ds_good, ds_nomrl, ds_u1_b2, ds_wrongtype, ds_nodim, "Mixed" cascade`);
    await pool.query("create table ds_good (id serial primary key, source_id text, title text not null, body text not null, embedding vector(768), embedding_mrl vector(256))");
    await pool.query("create table ds_nomrl (id serial primary key, source_id text, title text, body text, embedding vector(1024))");
    await pool.query("create table ds_u1_b2 (id serial primary key, source_id text, title text, body text, embedding vector(8))");
    await pool.query("create table ds_wrongtype (id serial primary key, source_id text, title text, body text, embedding real[])");
    await pool.query("create table ds_nodim (id serial primary key, source_id text, title text, body text, embedding vector)");
    await pool.query(`insert into ds_good (source_id, title, body) select 's' || g, '제목 ' || g, '본문 ' || g from generate_series(1, 7) g`);

    const tables = (await listTables(ctx)).filter((t) => t.table.startsWith("ds_"));
    assert.deepEqual(tables, [
      { table: "ds_good", rows: 7, dimensions: 768, mrlDimensions: 256 },
      { table: "ds_nomrl", rows: 0, dimensions: 1024, mrlDimensions: null }
    ]);
    assert.deepEqual(await describeTable(ctx, "ds_good"), { table: "ds_good", rows: 7, dimensions: 768, mrlDimensions: 256 });
    await assert.rejects(describeTable(ctx, "ds_wrongtype"), (error: unknown) => error instanceof SourceError && error.status === 404);
    await assert.rejects(describeTable(ctx, "ds_u1_b2"), (error: unknown) => error instanceof SourceError && error.status === 400);
    await assert.rejects(describeTable(ctx, 'x"; drop table ds_good; --'), (error: unknown) => error instanceof SourceError && error.code === "invalid-name");
    assert.deepEqual(await resolveRevision(ctx, { kind: "table", table: "ds_good" }), { kind: "table", rows: 7 });
    assert.equal(await countDocuments(ctx, { kind: "table", table: "ds_good" }), 7);

    const { preview } = await previewSource(ctx, { source: { kind: "table", table: "ds_good" }, limit: 3 });
    assert.deepEqual(preview.columns, ["id", "source_id", "title", "body"]);
    assert.deepEqual(
      preview.rows.map((r) => r.title),
      ["제목 1", "제목 2", "제목 3"]
    );
    assert.equal(preview.totalRows, 7);

    const server = express();
    server.use(express.json());
    server.use(datasetSourcesRouter(ctx));
    const listed = await request(server).get("/dataset-tables");
    assert.equal(listed.status, 200);
    assert.ok(listed.body.some((t: { table: string }) => t.table === "ds_good"));
    assert.ok(!listed.body.some((t: { table: string }) => t.table === "ds_u1_b2"));
  } finally {
    await pool.query(`drop table if exists ds_good, ds_nomrl, ds_u1_b2, ds_wrongtype, ds_nodim cascade`).catch(() => undefined);
    await pool.end();
  }
});
