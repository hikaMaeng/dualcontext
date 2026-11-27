import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type pg from "pg";
import type { Researcher } from "dualcontext_domain/common";
import { collect } from "../../collect/index.js";
import { reduceMrl } from "../../collect/pgvector/index.js";
import { excerpt } from "../../collect/pgvector/excerpt.js";
import { presetConfig, researcherPresets } from "../../seed/presets/researchers.js";
import { deleteDataset, excludeUnready, getDataset, listDatasets, withReadiness } from "../model/index.js";
import { searchDataset } from "../search/index.js";
import { createTestDatabase, mockModel, skipWithoutDatabase, vectorOf } from "../testing/index.js";
import { legacyDatasetIds, registerLegacyTables } from "./index.js";

// 6단계 이전: 옛 ds_* 테이블 → 「기존 테이블」 데이터셋. 멱등 · 비파괴, 옛 config.table 조사원의 결과 불변(회귀).
let pool: pg.Pool;
let drop: () => Promise<void>;
const dims = 8;
const mrl = 4;

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const unit = (values: number[]) => {
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0)) || 1;
  return values.map((value) => value / norm);
};
const cosine = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value * (b[index] as number), 0) / (Math.hypot(...a) * Math.hypot(...b));

type Seeded = { id: number; sourceId: string; title: string; body: string; vector: number[] };
const seeded: Seeded[] = [];

before(async () => {
  if (skipWithoutDatabase) return;
  ({ pool, drop } = await createTestDatabase(`dc_dslegacy_${process.pid}`));
  // 옛 initdb 003 과 같은 모양(차원만 시험용으로 작게): id serial, source_id, title, body, embedding, embedding_mrl + HNSW(축소).
  await pool.query(`create table ds_legal_terms (id serial primary key, source_id text, title text not null, body text not null, embedding vector(${dims}), embedding_mrl vector(${mrl}))`);
  await pool.query("create index ds_legal_terms_mrl on ds_legal_terms using hnsw (embedding_mrl vector_cosine_ops)");
  await pool.query(`create table ds_empty_news (id serial primary key, source_id text, title text not null, body text not null, embedding vector(${dims}), embedding_mrl vector(${mrl}))`);
  // 형태가 아닌 ds_ 테이블 · 빌드 테이블 이름은 이전 대상이 아니다.
  await pool.query("create table ds_notes (id serial primary key, title text, body text)");
  await pool.query(`create table ds_u99_b1 (id serial primary key, source_id text, title text not null, body text not null, embedding vector(${dims}))`);
  const next = random(2026);
  for (let index = 0; index < 40; index += 1) {
    const vector = unit(Array.from({ length: dims }, () => next() * 2 - 1));
    const title = index % 7 === 0 ? "합병" : `용어 ${index}`;
    const body = `${title} 설명 ${"내용 ".repeat(index * 40)}`;
    const sourceId = index === 5 ? "61" : "";
    const { rows } = await pool.query<{ id: number }>("insert into ds_legal_terms (source_id, title, body, embedding, embedding_mrl) values ($1, $2, $3, $4, $5) returning id", [
      sourceId,
      title,
      body,
      `[${vector.join(",")}]`,
      `[${reduceMrl(vector, mrl).join(",")}]`
    ]);
    seeded.push({ id: rows[0]!.id, sourceId, title, body, vector });
  }
});
after(async () => {
  if (!skipWithoutDatabase) await drop();
});

/** 옛 프리셋과 같은 설정(seed/presets 의 table() + 분야 스크립트의 idColumn). */
const legacyResearcher = (over: Record<string, unknown> = {}): Researcher => ({
  id: 1,
  name: "법률 용어 사전",
  description: "",
  keywords: [],
  enabled: true,
  type: "pgvector",
  config: { table: "ds_legal_terms", vectorColumn: "embedding", reducedColumn: "embedding_mrl", reducedDim: mrl, textColumn: "body", titleColumn: "title", topK: 3, ...over },
  procedureIds: [],
  defaultProcedureId: null,
  groupId: 1
});

const snapshotTable = async () => (await pool.query("select md5(string_agg(t::text, '|' order by id)) as hash, count(*)::int as n from ds_legal_terms t")).rows[0] as { hash: string; n: number };

/** 옛 경로 결과를 직접 계산: 축소 후보 topK×8 → 전체 차원 재순위 topK → minScore 0.72 → 1,200자 발췌. */
function expectedLegacy(query: string, topK = 3, minScore = 0.72) {
  const q = vectorOf(query, dims);
  return seeded
    .map((row) => ({ row, reduced: cosine(reduceMrl(row.vector, mrl), reduceMrl(q, mrl)), score: cosine(row.vector, q) }))
    .sort((a, b) => b.reduced - a.reduced)
    .slice(0, topK * 8)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .filter((item) => item.score >= minScore)
    .map(({ row, score }) => ({ title: row.title, text: excerpt(row.body, 1200), score: Number(score.toFixed(4)) }));
}

test("옛 config.table 조사원: 이전 전 · 후(두 번 실행) 결과가 같고, 직접 계산한 옛 규칙과 같으며, 테이블은 바뀌지 않는다", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "ai-default": dims } });
  // 1위 행과 같은 벡터를 질의로 써서 기준(0.72)을 넘는 결과가 생기게 한다.
  const target = seeded[13] as Seeded;
  const query = `@v:${target.vector.join(",")}`;
  const queries = [query, "합병의 뜻은 무엇인가", "@v:1,1,0,0,0,0,0,0 질문 61"];
  const before = await Promise.all(queries.map((text) => collect(pool, model, "", legacyResearcher(), text)));
  const beforeTable = await snapshotTable();
  assert.ok(before[0]!.length > 0 && before[0]![0]!.title === target.title);
  // 식별자 · 번호 참조(idColumn) 경로까지 같은 결과인지 보기 위해 idColumn 을 준 조사원도 함께.
  const withId = legacyResearcher({ idColumn: "source_id" });
  const beforeId = await collect(pool, model, "", withId, queries[2] as string);

  const registered = await registerLegacyTables(pool);
  assert.deepEqual(registered.sort(), ["ds_empty_news", "ds_legal_terms"]);
  assert.deepEqual(await registerLegacyTables(pool), []);

  const afterResults = await Promise.all(queries.map((text) => collect(pool, model, "", legacyResearcher(), text)));
  assert.deepEqual(afterResults, before);
  assert.deepEqual(await collect(pool, model, "", withId, queries[2] as string), beforeId);
  assert.deepEqual(await snapshotTable(), beforeTable);
  // 옛 규칙(제목 중복 제거 · 1,200자 발췌 · 0.72 기준)을 직접 계산한 값과 벡터 부분이 같다(식별자 일치 없는 질의).
  assert.deepEqual(before[0], expectedLegacy(query));
  // 질의 1위 행의 본문은 1,200자를 넘어 발췌된다(옛 경로의 snippetChars 가 그대로 적용됨).
  assert.ok((before[0]![0]!.text as string).endsWith("…(이하 생략)"));
});

test("이전 결과: 「기존 테이블」 데이터셋 + 그 테이블을 가리키는 ready 활성 빌드, 모델은 빈 값(AI 서버 설정 모델)", { skip: skipWithoutDatabase }, async () => {
  await registerLegacyTables(pool);
  const datasets = await listDatasets(pool);
  const terms = datasets.find((dataset) => dataset.name === "ds_legal_terms")!;
  assert.deepEqual(terms.source, { kind: "table", table: "ds_legal_terms" });
  assert.equal(terms.readiness, "ready");
  assert.deepEqual([terms.embedding.model, terms.embedding.dimensions, terms.embedding.mrlDimensions], ["", dims, mrl]);
  assert.equal(terms.latestBuild?.table, "ds_legal_terms");
  assert.equal(terms.latestBuild?.status, "ready");
  assert.deepEqual(terms.latestBuild?.revision, { kind: "table", rows: 40 });
  assert.deepEqual(terms.latestBuild?.counts, { documentsRead: 40, chunksMade: 40, vectorsStored: 40, vectorsCopied: 0, documentsSkipped: 0 });
  assert.equal(datasets.filter((dataset) => dataset.source.kind === "table").length, 2);
  assert.ok(!datasets.some((dataset) => ["ds_notes", "ds_u99_b1"].includes(dataset.name)));
  const ids = await legacyDatasetIds(pool);
  assert.equal(ids.get("ds_legal_terms"), terms.id);

  // 같은 테이블을 데이터셋 경로로 찾아도 같은 행이 1위다(점수는 같은 두 단계 계산).
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "ai-default": dims } });
  const target = seeded[13] as Seeded;
  const result = await searchDataset({ pool, model }, terms.id, `@v:${target.vector.join(",")}`, { topK: 3 });
  assert.equal(result.hits[0]!.id, target.id);
  assert.equal(result.hits[0]!.body, target.body);

  // 사용자가 고친 이름 · 모델은 다음 시작에도 덮어쓰지 않는다(출처 테이블로 이미 등록됨).
  await pool.query("update datasets set name = '법률 용어', embedding = jsonb_set(embedding, '{model}', '\"embeddinggemma2:mp\"') where id = $1", [terms.id]);
  assert.deepEqual(await registerLegacyTables(pool), []);
  const kept = (await getDataset(pool, terms.id))!;
  assert.deepEqual([kept.name, kept.embedding.model], ["법률 용어", "embeddinggemma2:mp"]);

  // 데이터셋을 지워도 옛 테이블은 남는다(다음 시작에 다시 등록된다).
  const before = await snapshotTable();
  assert.deepEqual(await deleteDataset(pool, terms.id), { deleted: true });
  assert.deepEqual(await snapshotTable(), before);
  assert.deepEqual(await registerLegacyTables(pool), ["ds_legal_terms"]);
});

test("준비 상태: 데이터셋 조사원만 datasetReadiness 를 갖고, ready 가 아니면 라우팅 후보에서 빠지며 옛 조사원은 그대로", { skip: skipWithoutDatabase }, async () => {
  await registerLegacyTables(pool);
  const ids = await legacyDatasetIds(pool);
  const notReady = (await pool.query<{ id: number }>("insert into datasets (name, source, chunking, embedding) values ('빈 데이터셋', '{\"kind\":\"upload\",\"uploadId\":\"u\",\"files\":[\"a\"]}', '{}', '{}') returning id")).rows[0]!.id;
  const researchers: Researcher[] = [
    legacyResearcher(),
    { ...legacyResearcher(), id: 2, name: "데이터셋 조사원", config: { datasetId: ids.get("ds_legal_terms"), topK: 3 } },
    { ...legacyResearcher(), id: 3, name: "준비 안 됨", config: { datasetId: notReady, topK: 3 } },
    { ...legacyResearcher(), id: 4, name: "없는 데이터셋", config: { datasetId: 99999, topK: 3 } },
    { ...legacyResearcher(), id: 5, name: "웹", type: "duckduckgo", config: { topK: 5 } }
  ];
  const listed = await withReadiness(pool, researchers);
  assert.deepEqual(listed.map((researcher) => researcher.datasetReadiness), [undefined, "ready", "empty", "empty", undefined]);
  assert.deepEqual(listed[0], researchers[0]);
  assert.deepEqual((await excludeUnready(pool, researchers)).map((researcher) => researcher.id), [1, 2, 5]);
});

test("행 0개 기존 테이블: 등록은 하되 empty(라우팅 후보 제외), 나중에 행이 적재되면 재시작 · 재빌드 없이 ready", { skip: skipWithoutDatabase }, async () => {
  await registerLegacyTables(pool);
  const ids = await legacyDatasetIds(pool);
  const emptyId = ids.get("ds_empty_news")!;
  const empty = (await getDataset(pool, emptyId))!;
  assert.equal(empty.readiness, "empty");
  assert.notEqual(empty.activeBuildId, null);
  assert.equal(empty.latestBuild?.counts.vectorsStored, 0);
  const researchers: Researcher[] = [
    { ...legacyResearcher(), id: 2, name: "행 있음", config: { datasetId: ids.get("ds_legal_terms"), topK: 3 } },
    { ...legacyResearcher(), id: 3, name: "행 없음", config: { datasetId: emptyId, topK: 3 } },
    { ...legacyResearcher(), id: 4, name: "옛 빈 테이블", config: { ...legacyResearcher().config, table: "ds_empty_news" } }
  ];
  assert.deepEqual((await withReadiness(pool, researchers)).map((researcher) => researcher.datasetReadiness), ["ready", "empty", undefined]);
  // 옛 config.table 조사원은 행 수와 무관하게 이전과 같이 후보다(데이터셋 준비 상태를 보지 않는다).
  assert.deepEqual((await excludeUnready(pool, researchers)).map((researcher) => researcher.id), [2, 4]);
  // 옛 적재 스크립트처럼 테이블에 직접 행을 넣는다: 빌드 기록은 그대로(0)여도 다음 읽기부터 ready.
  const vector = unit(Array.from({ length: dims }, (_, index) => index + 1));
  await pool.query("insert into ds_empty_news (source_id, title, body, embedding, embedding_mrl) values ('n1', '뉴스', '본문', $1, $2)", [`[${vector.join(",")}]`, `[${reduceMrl(vector, mrl).join(",")}]`]);
  try {
    assert.equal((await getDataset(pool, emptyId))!.readiness, "ready");
    assert.equal((await listDatasets(pool)).find((dataset) => dataset.id === emptyId)!.readiness, "ready");
    assert.deepEqual((await excludeUnready(pool, researchers)).map((researcher) => researcher.id), [2, 3, 4]);
  } finally {
    await pool.query("delete from ds_empty_news");
  }
  assert.equal((await getDataset(pool, emptyId))!.readiness, "empty");
});

test("프리셋: 새 설치는 등록된 기존 테이블 데이터셋을 가리키고(옛 기준 0.72 유지), 데이터셋이 없으면 옛 설정 그대로", () => {
  const terms = researcherPresets.find((preset) => preset.config.table === "ds_legal_terms")!;
  assert.deepEqual(presetConfig(terms, new Map([["ds_legal_terms", 7]])), { datasetId: 7, topK: 3, minScore: 0.72 });
  assert.deepEqual(presetConfig(terms, new Map()), terms.config);
  const web = researcherPresets.find((preset) => preset.type === "duckduckgo")!;
  assert.deepEqual(presetConfig(web, new Map([["ds_legal_terms", 7]])), web.config);
  // 프리셋의 pgvector 조사원은 모두 ds_* 테이블을 가리킨다(이전 대상).
  assert.ok(researcherPresets.filter((preset) => preset.type === "pgvector").every((preset) => /^ds_[a-z0-9_]+$/.test(String(preset.config.table))));
});

test("수집 경로: config.datasetId 조사원은 데이터셋 검색(청크 전체 · 점수 · perDoc)으로, 활성 빌드가 없으면 오류", { skip: skipWithoutDatabase }, async () => {
  await registerLegacyTables(pool);
  const ids = await legacyDatasetIds(pool);
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "ai-default": dims } });
  const target = seeded[13] as Seeded;
  const researcher: Researcher = { ...legacyResearcher(), id: 9, name: "데이터셋 조사원", config: { datasetId: ids.get("ds_legal_terms"), topK: 2, minScore: 0.72 } };
  const materials = await collect(pool, model, "", researcher, `@v:${target.vector.join(",")}`);
  assert.equal(materials[0]!.title, target.title);
  // 옛 경로와 달리 1,200자로 자르지 않는다.
  assert.equal(materials[0]!.text, target.body);
  assert.ok(target.body.length > 1200);
  assert.ok((materials[0]!.score ?? 0) > 0.99);
  const empty = (await pool.query<{ id: number }>("insert into datasets (name, source, chunking, embedding) values ('빈 수집', '{\"kind\":\"upload\",\"uploadId\":\"u\",\"files\":[\"a\"]}', '{}', '{}') returning id")).rows[0]!.id;
  await assert.rejects(collect(pool, model, "", { ...researcher, config: { datasetId: empty, topK: 2 } }, "질의"), /no active build/);
});
