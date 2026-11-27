import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import pg from "pg";
import type { DatasetContext } from "../../../datasets/types.js";
import { LegacyTableRejected } from "../../../datasets/sources/table/guard.js";
import { sampleCrawler } from "./crawler/index.js";
import { sampleTable } from "./table/index.js";
import type { SourceContext } from "./types.js";

// 표본 SQL(크롤 캐시 조인 · 옛 테이블 md5(ctid) 순서)을 진짜 PostgreSQL 에서 확인한다. DUALCONTEXT_TEST_DATABASE_URL 이 있을 때만 돈다.
// 옛 테이블 출처는 "public"."<table>" 을 읽으므로 임시 스키마가 아니라 public 에 고유 이름의 표를 만들고 끝나면 지운다.
const url = process.env.DUALCONTEXT_TEST_DATABASE_URL;
const skip = url ? false : "DUALCONTEXT_TEST_DATABASE_URL 이 없어 건너뜀";
const schema = `dc_authoring_sources_${process.pid}`;
const table = `dc_authoring_rows_${process.pid}`;
let pool: pg.Pool;
let ctx: SourceContext;

before(async () => {
  if (!url) return;
  pool = new pg.Pool({ connectionString: url, max: 2 });
  await pool.query(`create schema ${schema}`);
  await pool.query(`create table ${schema}.crawl_pages (researcher_id int, url text, title text not null default '', primary key (researcher_id, url))`);
  await pool.query(`create table ${schema}.crawl_chunks (researcher_id int, url text, idx int, text text not null, primary key (researcher_id, url, idx))`);
  await pool.query(`insert into ${schema}.crawl_pages values (3, 'https://a/1', '설치'), (3, 'https://a/2', ''), (4, 'https://b/1', '다른 조사원')`);
  await pool.query(`insert into ${schema}.crawl_chunks values (3, 'https://a/1', 0, '# 설치\n본문'), (3, 'https://a/1', 1, '## 설정\n본문'), (3, 'https://a/2', 0, '내용'), (4, 'https://b/1', 0, '남의 것')`);
  // 옛 테이블 관문은 고정 형태(id, source_id, title, body, embedding vector(N))만 읽는다.
  await pool.query("create extension if not exists vector");
  await pool.query(`create table public.${table} (id serial primary key, source_id text, title text, body text, embedding vector(3))`);
  await pool.query(`insert into public.${table} (source_id, title, body) select g::text, '질문 ' || g, '본문 ' || g from generate_series(1, 30) g`);
  await pool.query(`insert into public.${table} (source_id, title, body) values ('99', '빈 본문', '')`);
  await pool.query(`create table public.${table}_plain (post_id int, title text, body text)`);
  const scoped = new pg.Pool({ connectionString: url, max: 2, options: `-c search_path=${schema},public` });
  ctx = { datasets: { pool: scoped, model: undefined, dataDir: "/x", hf: undefined } as unknown as DatasetContext, sampleChunks: async () => [] };
});

after(async () => {
  if (!url) return;
  await ctx.datasets.pool.end();
  await pool.query(`drop schema ${schema} cascade`);
  await pool.query(`drop table public.${table}`);
  await pool.query(`drop table public.${table}_plain`);
  await pool.end();
});

test("DB: 크롤 표본은 그 조사원의 청크만, 제목 목록은 페이지 제목(없으면 URL)", { skip }, async () => {
  const set = await sampleCrawler(ctx, 3, 10);
  assert.equal(set.samples.length, 3);
  assert.ok(set.samples.every((sample) => sample.evidence.ref.startsWith("https://a/")));
  assert.deepEqual(set.titles, ["설치", "https://a/2"]);
  assert.deepEqual((await sampleCrawler(ctx, 3, 10)).samples.map((sample) => sample.evidence.ref), set.samples.map((sample) => sample.evidence.ref), "같은 데이터면 같은 표본");
});

test("DB: 옛 테이블 표본은 n 개 이하 · 빈 본문 제외 · ref = 테이블:id, id 열이 없으면 ctid", { skip }, async () => {
  const withId = await sampleTable(ctx, { table, textColumn: "body", titleColumn: "title", idColumn: "source_id" }, 5);
  assert.ok(withId.samples.length >= 4 && withId.samples.length <= 5);
  assert.ok(withId.samples.every((sample) => /^dc_authoring_rows_\d+:\d+$/.test(sample.evidence.ref) && sample.text !== ""));
  const withCtid = await sampleTable(ctx, { table, textColumn: "body" }, 3);
  assert.ok(withCtid.samples.every((sample) => /:\(\d+,\d+\)$/.test(sample.evidence.ref)));
  assert.equal((await sampleTable(ctx, { table: "dc_missing_table", textColumn: "body" }, 3)).skipped, "no-data");
  await assert.rejects(sampleTable(ctx, { table: `${table}_plain`, textColumn: "body" }, 3), LegacyTableRejected, "고정 형태가 아닌 테이블은 읽지 않는다");
});
