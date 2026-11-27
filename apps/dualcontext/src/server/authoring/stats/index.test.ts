import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import pg from "pg";
import type { StageConfig } from "dualcontext_domain/common";
import { operationalStats, ResearcherNotFound } from "./index.js";
import { summarize, type StatsRow } from "./summarize.js";

const stage = (minScore: number): StageConfig => ({ steps: [{ type: "embedding", topK: 3, minScore, margin: 0.1, parts: true, onError: "none" }] });
const routing = (minScore: number) => ({ groups: [{ id: 1, name: "전역", description: "", routerId: 1, procedureRouterId: null }], routers: [{ id: 1, name: "r", stage: stage(minScore) }] });
const run = (id: number, over: Partial<StatsRow>): StatsRow => ({ id, createdAt: `2026-11-0${id}T00:00:00.000Z`, query: `q${id}`, selected: false, materials: 0, score: null, routing: routing(0.7), ...over });

test("요약: 선택 수 · 자료 0 비율 · 실행 당시 기준값으로 근처 탈락(기준값 - 0.05 이상, 선택 안 됨)", () => {
  const stats = summarize(
    5,
    [
      run(4, { selected: true, materials: 3, score: 0.8 }),
      run(3, { selected: true, materials: 0, score: 0.75 }),
      run(2, { score: 0.66 }),
      run(1, { score: 0.6 }),
      run(5, { score: 0.69, routing: routing(0.9) }),
      run(6, { score: 0.72, routing: null })
    ],
    { groupId: 1, router: null },
    routing(0.7)
  );
  assert.equal(stats.selected, 2);
  assert.equal(stats.zeroMaterialRate, 0.5);
  assert.deepEqual(stats.nearMisses.map((miss) => [miss.runId, miss.threshold]), [[6, 0.7], [2, 0.7]], "기준 0.9 실행의 0.69 · 0.6 은 근처가 아니다. 스냅샷 없는 행은 지금 설정");
  assert.deepEqual(stats.window, { runs: 6, from: "2026-11-01T00:00:00.000Z", to: "2026-11-06T00:00:00.000Z" });
});

test("요약: 선택 0 이면 자료 0 비율은 null, 개별 라우터 조사원은 자기 라우터 기준", () => {
  const stats = summarize(5, [run(1, { score: 0.86 })], { groupId: 1, router: stage(0.9) }, routing(0.5));
  assert.equal(stats.zeroMaterialRate, null);
  assert.deepEqual(stats.nearMisses.map((miss) => miss.threshold), [0.9]);
});

// 진짜 PostgreSQL 이 필요한 시험(jsonb 집계 SQL). DUALCONTEXT_TEST_DATABASE_URL 이 있을 때만 돈다. 임시 스키마에 필요한 표만 만들고 지운다(textsearch_ko 불필요).
const url = process.env.DUALCONTEXT_TEST_DATABASE_URL;
const skip = url ? false : "DUALCONTEXT_TEST_DATABASE_URL 이 없어 건너뜀";
const schema = `dc_authoring_stats_${process.pid}`;
let pool: pg.Pool;

before(async () => {
  if (!url) return;
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  await admin.query(`create schema ${schema}`);
  await admin.end();
  pool = new pg.Pool({ connectionString: url, max: 2, options: `-c search_path=${schema}` });
  await pool.query(`create table routers (id serial primary key, name text not null, stage jsonb not null)`);
  await pool.query(`create table researcher_groups (id serial primary key, name text not null, description text not null default '', router_id int not null, procedure_router_id int)`);
  await pool.query(`create table researchers (id serial primary key, name text not null, group_id int not null default 1, router jsonb)`);
  await pool.query(`create table augment_runs (id serial primary key, created_at timestamptz not null default now(), query text not null, status text not null, settings jsonb not null,
    pairs jsonb not null default '[]', routing jsonb, researcher_names text[] not null default '{}')`);
  await pool.query(`insert into routers (name, stage) values ('전역 라우터', $1)`, [JSON.stringify(stage(0.7))]);
  await pool.query(`insert into researcher_groups (name, router_id) values ('전역', 1)`);
  await pool.query(`insert into researchers (name) values ('보안 공지')`);
  const insert = (query: string, status: string, names: string[], pairs: unknown, routingTrace: unknown, settings: unknown = { routing: routing(0.7) }) =>
    pool.query(`insert into augment_runs (query, status, settings, pairs, routing, researcher_names) values ($1, $2, $3, $4, $5, $6)`, [query, status, JSON.stringify(settings), JSON.stringify(pairs), routingTrace === null ? null : JSON.stringify(routingTrace), names]);
  await insert("선택 자료 있음", "ok", ["보안 공지"], [{ researcher: "보안 공지", materialCount: 2 }, { researcher: "보안 공지", materialCount: 1 }], { researchers: [{ name: "보안 공지", score: 0.81, selected: true }] });
  await insert("선택 자료 0", "ok", ["보안 공지"], [{ researcher: "보안 공지", materialCount: 0 }], { researchers: [{ name: "보안 공지", score: 0.75, selected: true }] });
  await insert("근처 탈락", "ok", ["웹"], [{ researcher: "웹", materialCount: 4 }], { researchers: [{ name: "웹", score: 0.9, selected: true }, { name: "보안 공지", score: 0.68, selected: false }] });
  await insert("먼 탈락", "error", [], "not-an-array", { researchers: [{ name: "보안 공지", score: 0.3, selected: false }] }, {});
  await insert("계획 모드(점수 없음)", "ok", [], [], { researchers: [] });
  await insert("진행 중", "running", ["보안 공지"], [{ researcher: "보안 공지", materialCount: 0 }], null);
});

after(async () => {
  if (!url) return;
  await pool.query(`drop schema ${schema} cascade`);
  await pool.end();
});

test("DB: 실행 로그에서 선택 수 · 자료 0 비율 · 근처 탈락을 집계하고 진행 중 실행은 세지 않는다", { skip }, async () => {
  const stats = await operationalStats(pool, 1, 200);
  assert.equal(stats.window.runs, 5);
  assert.equal(stats.selected, 2);
  assert.equal(stats.zeroMaterialRate, 0.5);
  assert.deepEqual(stats.nearMisses.map((miss) => [miss.query, miss.score, miss.threshold]), [["근처 탈락", 0.68, 0.7]]);
  assert.equal((await operationalStats(pool, 1, 2)).window.runs, 2, "runs 는 최근 N 건");
  await assert.rejects(operationalStats(pool, 99, 10), ResearcherNotFound);
});
