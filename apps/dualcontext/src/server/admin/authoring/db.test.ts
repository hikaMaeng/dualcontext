// 관리 API(라우팅 작성 지원)를 진짜 PostgreSQL 위에서 HTTP 로 돌린다. 모델은 가짜(결정적 벡터 · 정해진 답).
// DUALCONTEXT_TEST_DATABASE_URL 이 있을 때만 돈다. 임시 스키마 하나만 만들고 끝나면 지운다.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import test, { after, before } from "node:test";
import express from "express";
import pg from "pg";
import type { ResearcherDraft, RoutingCheck } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import { createCheckRunner } from "../../authoring/check/index.js";
import type { ModelClient } from "../../model/index.js";
import { ensureRouterConfig } from "../../routing/config/index.js";
import { ensureRoutingDefaults } from "../../routing/groups/index.js";
import { createSelectors } from "../../routing/index.js";
import { listResearchers } from "../researchers/index.js";
import { routerRouter } from "../router/index.js";
import { authoringAssistRouter } from "../authoring-assist/index.js";
import { authoringRouter } from "./index.js";

const url = process.env.DUALCONTEXT_TEST_DATABASE_URL;
const skip = url ? false : "DUALCONTEXT_TEST_DATABASE_URL 이 없어 건너뜀";
const schema = `dc_authoring_http_${process.pid}`;
const initdb = new URL("../../../../docker/initdb/", import.meta.url);
const vocab = ["날씨", "기온", "법", "판례", "요리"];
const vectorOf = (text: string) => [...vocab.map((word) => (text.includes(word) ? 1 : 0)), 0.2];

let pool: pg.Pool;
let base = "";
let close: () => Promise<void> = async () => undefined;
const ids: Record<string, number> = {};

const model = {
  settings: async () => ({ embedding: { model: "fake-embed", baseUrl: "", apiKey: "" }, chat: { model: "fake-chat", baseUrl: "", apiKey: "" } }),
  embed: async (texts: string[]) => texts.map(vectorOf),
  chat: async () => "[]",
  forRun: () => model,
  stats: () => ({})
} as unknown as ModelClient;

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
  pool = new pg.Pool({ connectionString: url, max: 4, options: `-c search_path=${schema},public` });
  for (const file of readdirSync(initdb).filter((name) => name.endsWith(".sql")).sort()) await pool.query(readFileSync(new URL(file, initdb), "utf8"));
  await ensureRouterConfig(pool);
  await ensureRoutingDefaults(pool);
  // 기본 라우터: 임베딩 한 단계(topK 1 이라 빼앗기가 보인다).
  await pool.query(`update routers set stage = $1 where id = 1`, [JSON.stringify({ steps: [{ type: "embedding", topK: 1, minScore: 0.3, margin: 1, parts: true, onError: "none" }] })]);
  for (const [name, description] of [["기상", "날씨 기온"], ["법률", "법 판례"], ["요리", "요리"]]) {
    ids[name] = (await pool.query<{ id: number }>(`insert into researchers (name, description, keywords, enabled, type, config) values ($1, $2, '{}', true, 'folder', '{}') returning id`, [name, description])).rows[0].id;
  }
  const deps = { pool, model, dataDir: "" } as unknown as Deps;
  const checks = createCheckRunner(deps);
  const app = express().use(express.json()).use("/api/admin", authoringRouter(deps, checks)).use("/api/admin", routerRouter(deps)).use("/api/admin", authoringAssistRouter(deps, {} as never, checks));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin`;
  close = async () => {
    await checks.close();
    await new Promise((resolve) => server.close(resolve));
  };
});

after(async () => {
  if (!url) return;
  await close();
  await pool.query(`drop schema ${schema} cascade`);
  await pool.end();
  await lock?.query("select pg_advisory_unlock(20261127)");
  await lock?.end();
});

const call = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
};
const draft = (over: Partial<ResearcherDraft> = {}): ResearcherDraft => ({ id: ids["법률"], name: "법률", description: "법 판례와 날씨 기온 소송", keywords: [], type: "folder", config: {}, groupId: 1, enabled: true, router: null, routing: null, ...over });

test("임베딩 점검 · 미리보기 초안: 조사원 행(글 · embedding · embedding_key)이 바뀌지 않고 결과는 실제 라우팅과 같다", { skip }, async () => {
  // 실제 라우팅을 한 번 돌려 저장된 조사원의 임베딩 캐시를 채운다(그 뒤 상태가 비교 기준).
  await createSelectors(pool, model).selectResearchers("날씨", await listResearchers(pool));
  const snapshot = async () => (await pool.query(`select id, name, description, keywords, embedding, embedding_key, routing from researchers order by id`)).rows;
  const before = await snapshot();
  assert.ok(before.every((row) => row.embedding_key !== null), "캐시가 채워져 있다");
  const check = await call("POST", "/authoring/embedding-check", { draft: draft(), queries: [{ researcherId: ids["법률"], text: "날씨 기온 법 판례 소송", kind: "manual", purpose: "tune", expect: "select", expectedOthers: [], source: {} }] });
  assert.equal(check.status, 200, JSON.stringify(check.body));
  const row = check.body.rows[0];
  assert.equal(row.selected, true);
  assert.deepEqual(row.funnel.embedding.reason, null);
  assert.deepEqual(check.body.metrics.all.stolen, [{ query: "날씨 기온 법 판례 소송", from: "기상" }], "초안 전에는 기상이 골라졌다");
  assert.equal(typeof check.body.ms, "number");
  const preview = await call("POST", "/router/preview", { query: "날씨 기온 법 판례 소송", procedures: false, draft: draft() });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.deepEqual(preview.body.selected, ["법률"]);
  const items = preview.body.candidates[0].items as { name: string; draft: boolean; passed: boolean; reason: string | null }[];
  assert.deepEqual(items.map((item) => [item.name, item.draft, item.passed, item.reason]), [["법률", true, true, null], ["기상", false, false, "top-k"], ["요리", false, false, "below-min-score"]]);
  assert.deepEqual(await snapshot(), before, "저장 값 · 임베딩 캐시 불변");
  // 같은 질의의 실제 라우팅(저장된 상태)은 기상을 고른다(법률과 동점, 먼저 온 쪽): 점검의 기준 판정과 같다.
  assert.deepEqual((await call("POST", "/router/preview", { query: "날씨 기온 법 판례 소송", procedures: false })).body.selected, ["기상"]);
});

test("점검 작업: 시작(202) → 완료, 목록 · 스냅샷 · 다시 돌리기, 예상 호출 수", { skip }, async () => {
  await call("POST", "/routing-queries", [
    { researcherId: ids["법률"], text: "판례 해석", kind: "manual", expect: "select" },
    { researcherId: null, text: "요리 추천", kind: "unrelated", expect: "avoid", purpose: "verify" }
  ]);
  const estimate = await call("POST", "/authoring/checks/estimate", { draft: draft(), stages: ["embedding", "llm"] });
  assert.equal(estimate.body.queries, 2, "저장된 세트 + 공통 세트");
  assert.equal(estimate.body.chatCalls, 0, "LLM 단계가 없는 라우터");
  const started = await call("POST", "/authoring/checks", { draft: draft(), stages: ["embedding", "llm"], repeats: 2 });
  assert.equal(started.status, 202);
  let check: RoutingCheck = started.body;
  for (let tries = 0; tries < 200 && (check.status === "queued" || check.status === "running"); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    check = (await call("GET", `/authoring/checks/${started.body.id}`)).body;
  }
  assert.equal(check.status, "done", check.error ?? "");
  assert.deepEqual(check.result?.rows.map((row) => [row.query.text, row.selected, row.funnel.llm?.note]), [["판례 해석", true, "no-llm-step"], ["요리 추천", false, "no-llm-step"]]);
  assert.equal(check.result?.metrics.verify.unrelatedFalseRate, 0);
  assert.deepEqual(check.snapshot.compared, ["기상", "요리"]);
  assert.equal(check.stale, true, "초안 설명이 저장된 것과 다르다");
  const list = await call("GET", `/authoring/checks?researcherId=${ids["법률"]}`);
  assert.deepEqual(list.body.map((entry: RoutingCheck) => entry.id), [check.id]);
  const rerun = await call("POST", `/authoring/checks/${check.id}/rerun`);
  assert.equal(rerun.status, 202);
  assert.equal(rerun.body.snapshot.draft.description, "법 판례", "지금(저장된) 설정으로 다시 돈다");
  assert.equal((await call("GET", "/authoring/checks/999999")).status, 404);
});

test("질의 가져오기(route-eval-set 형식) · 로그 라벨 · 분석 기록 HTTP", { skip }, async () => {
  const entries = [
    { set: "calibration", query: "판례 찾아줘", topics: [["법률"]], allowed: [], id: 1 },
    { set: "heldout", query: "내일 기온", topics: [["기상"]], allowed: [], id: 2 },
    { set: "real", query: "고양이 사료", topics: [], allowed: [], id: 3 }
  ];
  const imported = await call("POST", "/routing-queries/import", { researcherId: ids["법률"], set: "route-eval-set", format: "route-eval-set", entries });
  assert.equal(imported.status, 201, JSON.stringify(imported.body));
  assert.deepEqual(imported.body.map((query: { text: string; expect: string; purpose: string; expectedOthers: number[] }) => [query.text, query.expect, query.purpose, query.expectedOthers]), [
    ["판례 찾아줘", "select", "tune", []],
    ["내일 기온", "avoid", "verify", [ids["기상"]]],
    ["고양이 사료", "avoid", "verify", []]
  ]);
  const common = await call("GET", "/routing-queries?researcherId=common");
  assert.ok(common.body.every((query: { researcherId: number | null }) => query.researcherId === null));
  assert.equal((await call("GET", "/routing-queries?researcherId=abc")).status, 400);
  const run = (await pool.query<{ id: number }>(`insert into augment_runs (query, status, duration_ms, settings, pairs) values ('로그 질의', 'ok', 1, '{}', '[]') returning id`)).rows[0].id;
  const labeled = await call("POST", "/routing-queries/from-run", { runId: run, researcherId: ids["법률"], expect: "avoid" });
  assert.deepEqual([labeled.status, labeled.body.text, labeled.body.kind, labeled.body.source.runId], [201, "로그 질의", "log", run]);
  assert.equal((await call("POST", "/routing-queries/from-run", { runId: 999999, researcherId: ids["법률"], expect: "avoid" })).status, 404);
  const candidates = await call("GET", `/routing-queries/candidates?researcherId=${ids["법률"]}&limit=5`);
  assert.equal(candidates.status, 200);
  const finding = await call("POST", "/routing-findings", { target: { kind: "researcher", id: ids["법률"] }, observation: "관측", evidence: { reports: ["test/x.md"] }, author: "script" });
  assert.equal(finding.status, 201);
  assert.deepEqual(finding.body.evidence, { runIds: [], queries: [], reports: ["test/x.md"] });
  const updated = await call("PUT", `/routing-findings/${finding.body.id}`, { status: "disproved" });
  assert.equal(updated.body.status, "disproved");
  assert.equal((await call("GET", `/routing-findings?targetKind=researcher&targetId=${ids["법률"]}&status=disproved`)).body.length, 1);
  assert.equal((await call("DELETE", `/routing-findings/${finding.body.id}`)).status, 204);
  assert.equal((await call("DELETE", `/routing-findings/${finding.body.id}`)).status, 404);
  const lint = await call("POST", "/authoring/lint", { draft: draft({ description: "무엇이든", keywords: ["세법"] }) });
  assert.deepEqual(lint.body.warnings.map((warning: { code: string }) => warning.code), ["short-description", "catch-all", "keyword-only-term"]);
});

test("후보 범위(excludeUnready): 준비 안 된 데이터셋 조사원은 정적 검사의 이웃 · 이웃 대조에서 빠진다", { skip }, async () => {
  // 없는 데이터셋(9999)을 가리키는 벡터 데이터 조사원 = 준비 안 됨(empty). 글은 초안과 같다.
  await pool.query(`insert into researchers (name, description, keywords, enabled, type, config) values ('데이터 묶음', '기온 판례 요리', '{}', true, 'pgvector', '{"datasetId": 9999, "topK": 3}')`);
  const fresh = draft({ id: null, name: "", description: "기온 판례 요리" });
  const lint = await call("POST", "/authoring/lint", { draft: fresh });
  assert.equal(lint.status, 200, JSON.stringify(lint.body));
  assert.ok(!lint.body.warnings.some((warning: { code: string }) => warning.code === "neighbor-too-similar"), JSON.stringify(lint.body.warnings));
  const neighbors = await call("POST", "/authoring/neighbors", { draft: fresh, limit: 5 });
  assert.equal(neighbors.status, 200, JSON.stringify(neighbors.body));
  assert.ok(!neighbors.body.neighbors.some((neighbor: { name: string }) => neighbor.name === "데이터 묶음"), "이웃 대조 후보에도 없다");
  assert.deepEqual(neighbors.body.neighbors.map((neighbor: { name: string }) => neighbor.name).sort(), ["기상", "법률", "요리"]);
  // 반증 확인: 같은 조사원이 후보 규칙을 통과하는 종류(folder)면 바로 그 조사원이 「이웃과 과도한 유사」로 잡힌다.
  await pool.query(`update researchers set type = 'folder', config = '{}' where name = '데이터 묶음'`);
  const after = await call("POST", "/authoring/lint", { draft: fresh });
  assert.equal(after.body.warnings.find((warning: { code: string }) => warning.code === "neighbor-too-similar")?.neighbor?.name, "데이터 묶음");
});
