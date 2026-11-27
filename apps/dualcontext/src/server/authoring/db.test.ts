// 라우팅 작성 지원(담당 E)의 SQL 을 진짜 PostgreSQL 에서 확인한다: 점검 질의 · 분석 기록 · 점검 기록 보존 · 로그 후보 · 로그 라벨.
// DUALCONTEXT_TEST_DATABASE_URL 이 있을 때만 돈다(pgvector + textsearch_ko). 임시 스키마 하나만 만들고 끝나면 지운다.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test, { after, before } from "node:test";
import pg from "pg";
import { retainedChecksPerResearcher, type RoutingCheckSnapshot } from "dualcontext_domain/common";
import { ensureRoutingDefaults } from "../routing/groups/index.js";
import { insertCheck, listChecks } from "./check/store/index.js";
import { createFinding, deleteFinding, listFindings, updateFinding } from "./findings/index.js";
import { createQueries, deleteQuery, importQueries, labelFromRun, listQueries, queryCandidates, updateQuery } from "./queries/index.js";

const url = process.env.DUALCONTEXT_TEST_DATABASE_URL;
const skip = url ? false : "DUALCONTEXT_TEST_DATABASE_URL 이 없어 건너뜀";
const schema = `dc_authoring_test_${process.pid}`;
const initdb = new URL("../../../docker/initdb/", import.meta.url);
let pool: pg.Pool;
let legal = 0;
let weather = 0;

// 임시 스키마마다 initdb 가 확장(vector · textsearch_ko)을 그 스키마에 만든다: 같은 DB 를 쓰는 시험 파일이 동시에 돌면 확장 생성이 겹친다.
// 이 잠금(키 20261127)을 가진 파일끼리는 차례로 돈다. 파일이 끝날 때 푼다.
let lock: pg.Client | null = null;

before(async () => {
  if (!url) return;
  lock = new pg.Client({ connectionString: url });
  await lock.connect();
  await lock.query("select pg_advisory_lock(20261127)");
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  await admin.query(`create schema ${schema}`);
  await admin.end();
  pool = new pg.Pool({ connectionString: url, max: 2, options: `-c search_path=${schema},public` });
  for (const file of readdirSync(initdb).filter((name) => name.endsWith(".sql")).sort()) await pool.query(readFileSync(new URL(file, initdb), "utf8"));
  await ensureRoutingDefaults(pool);
  const insert = async (name: string) => (await pool.query<{ id: number }>(`insert into researchers (name, description, keywords, enabled, type, config) values ($1, '', '{}', true, 'folder', '{}') returning id`, [name])).rows[0].id;
  legal = await insert("법률");
  weather = await insert("기상");
});

after(async () => {
  if (!url) return;
  await pool.query(`drop schema ${schema} cascade`);
  await pool.end();
  await lock?.query("select pg_advisory_unlock(20261127)");
  await lock?.end();
});

test("점검 질의: 만들기(여럿, 입력 순서) · 공통 세트 포함 목록 · 부분 수정 · 삭제", { skip }, async () => {
  const created = await createQueries(pool, [
    { researcherId: legal, text: " 판례 해석 ", kind: "manual", purpose: "tune", expect: "select", expectedOthers: [], source: { generator: "manual" } },
    { researcherId: legal, text: "오늘 날씨", kind: "neighbor", purpose: "verify", expect: "avoid", expectedOthers: [weather], source: {} },
    { researcherId: null, text: "강아지 훈련", kind: "unrelated", purpose: "tune", expect: "avoid", expectedOthers: [], source: {} }
  ]);
  assert.deepEqual(created.map((query) => query.text), ["판례 해석", "오늘 날씨", "강아지 훈련"]);
  assert.deepEqual(created[1].expectedOthers, [weather]);
  assert.deepEqual((await listQueries(pool, legal, { includeCommon: false })).map((query) => query.text), ["판례 해석", "오늘 날씨"]);
  assert.deepEqual((await listQueries(pool, legal, { includeCommon: true })).map((query) => query.text), ["판례 해석", "오늘 날씨", "강아지 훈련"]);
  assert.deepEqual((await listQueries(pool, null, { includeCommon: false })).map((query) => query.text), ["강아지 훈련"]);
  const updated = await updateQuery(pool, created[0].id, { purpose: "verify" });
  assert.deepEqual([updated?.text, updated?.purpose, updated?.expect], ["판례 해석", "verify", "select"]);
  assert.equal(await deleteQuery(pool, created[2].id), true);
  assert.equal(await deleteQuery(pool, created[2].id), false);
  assert.equal(await updateQuery(pool, 999999, { text: "x" }), null);
});

test("평가 세트 가져오기: kind imported · source.set, 이미 있는 글은 건너뜀", { skip }, async () => {
  const first = await importQueries(pool, { researcherId: weather, set: "route-eval-set", items: [{ text: "내일 비 와?", expect: "select" }, { text: "내일 비 와?", expect: "select" }, { text: "판례", expect: "avoid", purpose: "verify", expectedOthers: [legal] }] });
  assert.deepEqual(first.map((query) => [query.text, query.kind, query.purpose, query.source.set]), [["내일 비 와?", "imported", "tune", "route-eval-set"], ["판례", "imported", "verify", "route-eval-set"]]);
  assert.deepEqual(await importQueries(pool, { researcherId: weather, set: "route-eval-set", items: [{ text: "판례", expect: "avoid" }] }), []);
});

test("분석 기록: 만들기 · 대상/상태 거르기 · 상태 변경(반영 · 반증) · 삭제", { skip }, async () => {
  const finding = await createFinding(pool, {
    target: { kind: "researcher", id: legal },
    observation: "0.692(1위 0.7476, 격차 0.0556)로 탈락",
    evidence: { runIds: [36, 37], queries: ["q"], reports: ["test/20261115/new-researchers_report.md"] },
    settings: { margin: 0.05 },
    author: "analysis-session",
    status: "open"
  });
  assert.deepEqual(finding.evidence.runIds, [36, 37]);
  await createFinding(pool, { target: { kind: "group", id: 1 }, observation: "그룹 관측", evidence: { runIds: [], queries: [], reports: [] }, settings: null, author: "", status: "open" });
  assert.deepEqual((await listFindings(pool, { targetKind: "researcher", targetId: legal, status: "open" })).map((entry) => entry.id), [finding.id]);
  const applied = await updateFinding(pool, finding.id, { status: "applied" });
  assert.equal(applied?.status, "applied");
  assert.equal(applied?.observation, finding.observation);
  assert.deepEqual(await listFindings(pool, { targetKind: "researcher", status: "open" }), []);
  assert.equal(await deleteFinding(pool, finding.id), true);
});

test("점검 기록 보존: 조사원당 최근 retainedChecksPerResearcher 개(진행 중은 지우지 않음)", { skip }, async () => {
  const snapshot = { fingerprint: "x" } as unknown as RoutingCheckSnapshot;
  const running = await insertCheck(pool, legal, snapshot, 1);
  await pool.query(`update routing_checks set status = 'running' where id = $1`, [running.id]);
  for (let index = 0; index < retainedChecksPerResearcher + 3; index += 1) {
    const check = await insertCheck(pool, legal, snapshot, 1);
    await pool.query(`update routing_checks set status = 'done' where id = $1`, [check.id]);
  }
  const { rows } = await pool.query<{ count: string }>(`select count(*) from routing_checks where researcher_id = $1`, [legal]);
  assert.equal(Number(rows[0].count), retainedChecksPerResearcher + 1, "끝난 것 N 개 + 진행 중 1 개");
  assert.equal((await listChecks(pool, legal)).length, retainedChecksPerResearcher);
  await insertCheck(pool, null, snapshot, 1);
  assert.equal((await listChecks(pool, null)).length, 1, "새 초안 기록은 따로");
});

test("로그 후보와 라벨: 조사원 0개 · 자료 0 · 기준값 근처, 라벨은 질의 글을 복사해 kind log", { skip }, async () => {
  const run = async (query: string, routing: unknown, pairs: unknown[]) =>
    (await pool.query<{ id: number }>(`insert into augment_runs (query, status, duration_ms, settings, pairs, routing, researcher_routing) values ($1, 'ok', 1, '{}', $2, $3, 'embedding') returning id`, [query, JSON.stringify(pairs), JSON.stringify(routing)])).rows[0].id;
  const pair = (researcher: string, materialCount: number) => ({ researcher, procedure: null, materialCount, materials: [], procedureRouting: "none" });
  const none = await run("아무도 안 고른 질의", { researchers: [{ name: "법률", score: 0.4, selected: false }], procedures: [] }, []);
  const empty = await run("자료 없는 판례 질의", { researchers: [{ name: "법률", score: 0.8, selected: true }], procedures: [] }, [pair("법률", 0)]);
  // 기본 라우터의 첫 임베딩 단계 기준값(defaultResearcherStage)에 가깝게: 1위(기상) - 아주 조금.
  const { rows: stage } = await pool.query<{ stage: { steps: { type: string; minScore: number; margin: number }[] } }>(`select stage from routers where id = 1`);
  const rule = stage[0].stage.steps.find((step) => step.type === "embedding");
  const top = Math.max(rule ? rule.minScore + 0.1 : 0.9, 0.5);
  const threshold = rule ? Math.max(rule.minScore, top - rule.margin) : 0;
  const near = await run("기준 근처 질의", { researchers: [{ name: "기상", score: top, selected: true }, { name: "법률", score: threshold - 0.01, selected: false }], procedures: [] }, [pair("기상", 1)]);
  const candidates = await queryCandidates(pool, legal, 50);
  assert.deepEqual(candidates.map((candidate) => [candidate.runId, candidate.reason]), [[none, "no-researcher"], [empty, "no-material"], ...(rule ? [[near, "near-threshold"]] : [])]);
  const labeled = await labelFromRun(pool, { runId: empty, researcherId: legal, expect: "select" });
  assert.deepEqual([labeled?.text, labeled?.kind, labeled?.source.runId, labeled?.source.planItem], ["자료 없는 판례 질의", "log", empty, false]);
  assert.ok(!(await queryCandidates(pool, legal, 50)).some((candidate) => candidate.runId === empty), "라벨을 단 질의는 후보에서 빠진다");
  const item = await labelFromRun(pool, { runId: none, researcherId: legal, expect: "avoid", purpose: "verify", query: "아이템: 설명" });
  assert.deepEqual([item?.text, item?.source.planItem, item?.purpose], ["아이템: 설명", true, "verify"]);
  assert.equal(await labelFromRun(pool, { runId: 999999, researcherId: legal, expect: "select" }), null);
  // 로그가 지워져도 질의 글은 남는다(복사).
  await pool.query(`delete from augment_runs where id = $1`, [empty]);
  assert.ok((await listQueries(pool, legal, { includeCommon: false })).some((query) => query.text === "자료 없는 판례 질의"));
});
