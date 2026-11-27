import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type pg from "pg";
import { datasetChunkingDefaults, datasetEmbeddingDefaults, type DatasetEmbedding, type DatasetMapping } from "dualcontext_domain/common";
import { reduceMrl } from "../../collect/pgvector/index.js";
import { saveDataset } from "../model/index.js";
import { createBuildTable, createVectorIndex, insertChunks } from "../store/index.js";
import { createTestSchema, mockModel, skipWithoutDatabase, vectorOf } from "../testing/index.js";
import type { DatasetChunk } from "../types.js";
import { DatasetNotReady, sampleChunks, searchDataset } from "./index.js";
import { pickHits } from "./select.js";

// 검색 SQL(실제 pgvector): 행 id 중복 제거 · perDoc · 청크 전체 · minScore · 식별자 검색 임계 · ef_search · MRL 2단계.
let pool: pg.Pool;
let drop: () => Promise<void>;

before(async () => {
  if (skipWithoutDatabase) return;
  ({ pool, drop } = await createTestSchema(`dc_dssearch_${process.pid}`));
});
after(async () => {
  if (!skipWithoutDatabase) await drop();
});

let sequence = 0;
const embedding = (over: Partial<DatasetEmbedding>): DatasetEmbedding => ({ ...datasetEmbeddingDefaults, model: "mock-4", dimensions: 4, mrlDimensions: null, queryPrefix: "query: ", ...over });

/** 데이터셋 + 빌드 테이블을 만들고 행을 넣은 뒤 그 빌드를 활성으로 둔다(빌더 없이 검색만 시험). */
async function datasetWith(rows: { docId: string; chunkIndex?: number; body: string; vector: number[]; title?: string; sourceId?: string }[], emb: DatasetEmbedding, index = true, mapping: DatasetMapping | null = null) {
  sequence += 1;
  const dataset = await saveDataset(pool, null, { name: `search-${sequence}`, source: { kind: "upload", uploadId: "u", files: ["f"] }, mapping: null, chunking: datasetChunkingDefaults, embedding: emb });
  const build = (await pool.query<{ id: number }>("insert into dataset_builds (dataset_id, status, snapshot) values ($1, 'ready', $2) returning id", [dataset.id, { embedding: emb, mapping }])).rows[0]!.id;
  const table = `ds_u${dataset.id}_b${build}`;
  await createBuildTable(pool, table, emb.dimensions as number, emb.mrlDimensions);
  const chunks = rows.map((row) => ({
    chunk: { docId: row.docId, sourceId: row.sourceId ?? row.docId, chunkIndex: row.chunkIndex ?? 0, title: row.title ?? row.docId, body: row.body, embedText: row.body, tokenCount: 1, contentHash: "h" } satisfies DatasetChunk,
    embedding: row.vector,
    mrl: emb.mrlDimensions === null ? null : reduceMrl(row.vector, emb.mrlDimensions)
  }));
  for (let start = 0; start < chunks.length; start += 500) await insertChunks(pool, table, chunks.slice(start, start + 500));
  if (index) await createVectorIndex(pool, table, emb.mrlDimensions === null ? "embedding" : "embedding_mrl");
  await pool.query("update dataset_builds set table_name = $2 where id = $1", [build, table]);
  await pool.query("update datasets set active_build_id = $2 where id = $1", [dataset.id, build]);
  await pool.query("analyze " + `"${table}"`);
  return { datasetId: dataset.id, buildId: build, table };
}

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
const cosine = (a: number[], b: number[]) => {
  const dot = a.reduce((sum, value, index) => sum + value * (b[index] as number), 0);
  const norm = (v: number[]) => Math.sqrt(v.reduce((sum, value) => sum + value * value, 0));
  return dot / (norm(a) * norm(b));
};

test("행 id 중복 제거 + 문서당 perDoc + 청크 전체(1,200자로 자르지 않음) + minScore", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "mock-4", dims: { "mock-4": 4 } });
  const long = "긴 본문 문장입니다. ".repeat(250);
  const { datasetId } = await datasetWith(
    [
      { docId: "a", chunkIndex: 0, body: long, vector: [1, 0.01, 0, 0], title: "같은 제목" },
      { docId: "a", chunkIndex: 1, body: "a1", vector: [1, 0.02, 0, 0], title: "같은 제목" },
      { docId: "a", chunkIndex: 2, body: "a2", vector: [1, 0.03, 0, 0], title: "같은 제목" },
      { docId: "b", body: "b0", vector: [1, 0.2, 0, 0] },
      { docId: "c", body: "c0", vector: [0.2, 1, 0, 0] },
      { docId: "d", body: "d0", vector: [0, 0, 1, 0] }
    ],
    embedding({})
  );
  const query = "@v:1,0,0,0";
  const two = await searchDataset({ pool, model }, datasetId, query, { topK: 3, perDoc: 2 });
  assert.deepEqual(two.hits.map((hit) => `${hit.docId}${hit.chunkIndex}`), ["a0", "a1", "b0"]);
  assert.equal(two.hits[0]!.body, long);
  assert.ok(long.length > 1200);
  const one = await searchDataset({ pool, model }, datasetId, query, { topK: 3, perDoc: 1 });
  assert.deepEqual(one.hits.map((hit) => hit.docId), ["a", "b", "c"]);
  // 기본 minScore 0: 직교(점수 0)인 d 까지 들어온다. 기준을 올리면 그 아래는 빠진다.
  const all = await searchDataset({ pool, model }, datasetId, query, { topK: 10, perDoc: 5 });
  assert.equal(all.hits.length, 6);
  const strict = await searchDataset({ pool, model }, datasetId, query, { topK: 10, perDoc: 5, minScore: 0.9 });
  assert.deepEqual(strict.hits.map((hit) => `${hit.docId}${hit.chunkIndex}`), ["a0", "a1", "a2", "b0"]);
  assert.ok(strict.hits.every((hit) => (hit.score ?? 0) >= 0.9));
  assert.equal(strict.mrlDimensions, null);
  assert.equal(strict.dimensions, 4);
});

test("식별자 검색: 행 수 5,000 이하는 기본으로 켜고, 넘으면 기본으로 끄며 명시하면 켠다", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "mock-4", dims: { "mock-4": 4 } });
  const cveRow = { docId: "cve", body: "CVE-2024-21709 취약점 설명", vector: [0, 0, 1, 0], sourceId: "61" };
  const idMapping: DatasetMapping = { title: "", body: "{q}", embedText: "", sourceId: "{id}" };
  const small = await datasetWith([cveRow, { docId: "x", body: "다른 글", vector: [1, 0, 0, 0] }], embedding({}), true, idMapping);
  const query = "@v:1,0,0,0 CVE-2024-21709 은 무엇인가";
  const smallHits = await searchDataset({ pool, model }, small.datasetId, query, { topK: 3, minScore: 0.5 });
  assert.deepEqual(smallHits.hits.map((hit) => [hit.docId, hit.match ?? "vector"]), [["cve", "identifier"], ["x", "vector"]]);
  // 「질문 61」 같은 번호 참조는 source_id 로 찾는다(매핑에 원본 ID 열이 있을 때만).
  const ref = await searchDataset({ pool, model }, small.datasetId, "@v:1,0,0,0 질문 61 의 답", { topK: 1, minScore: 0.5 });
  assert.equal(ref.hits[0]!.docId, "cve");
  // 원본 ID 매핑이 없으면(source_id = 행 번호 · 파일 경로) 번호 참조를 하지 않는다: 같은 행이 있어도 붙지 않는다.
  const noIdColumn = await datasetWith([cveRow, { docId: "x", body: "다른 글", vector: [1, 0, 0, 0] }], embedding({}));
  const noRef = await searchDataset({ pool, model }, noIdColumn.datasetId, "@v:1,0,0,0 질문 61 의 답", { topK: 1, minScore: 0.5 });
  assert.deepEqual(noRef.hits.map((hit) => [hit.docId, hit.match ?? "vector"]), [["x", "vector"]]);
  // 글자 식별자(CVE)는 번호 열과 무관하게 찾는다.
  const noIdLiteral = await searchDataset({ pool, model }, noIdColumn.datasetId, query, { topK: 3, minScore: 0.5 });
  assert.deepEqual(noIdLiteral.hits.map((hit) => [hit.docId, hit.match ?? "vector"]), [["cve", "identifier"], ["x", "vector"]]);

  const filler = Array.from({ length: 5001 }, (_, index) => ({ docId: `f${index}`, body: `채움 ${index}`, vector: [0, 1, 0, 0] }));
  const large = await datasetWith([cveRow, ...filler], embedding({}), true, idMapping);
  const off = await searchDataset({ pool, model }, large.datasetId, query, { topK: 3, minScore: 0.5 });
  assert.equal(off.hits.length, 0);
  const on = await searchDataset({ pool, model }, large.datasetId, query, { topK: 3, minScore: 0.5, identifierSearch: true });
  assert.deepEqual(on.hits.map((hit) => [hit.docId, hit.match]), [["cve", "identifier"]]);
  const forcedOff = await searchDataset({ pool, model }, small.datasetId, query, { topK: 3, minScore: 0.5, identifierSearch: false });
  assert.deepEqual(forcedOff.hits.map((hit) => hit.docId), ["x"]);
});

test("ef_search: HNSW 후보를 topK × 8 로 올려 perDoc 1 에서도 topK 개 문서를 채운다(기본 40 이면 모자란다)", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "mock-8", dims: { "mock-8": 8 } });
  const next = random(7);
  const rows: { docId: string; chunkIndex: number; body: string; vector: number[] }[] = [];
  for (let doc = 0; doc < 250; doc += 1) {
    const base = Array.from({ length: 8 }, () => next() * 2 - 1);
    for (let chunk = 0; chunk < 8; chunk += 1) rows.push({ docId: `doc${doc}`, chunkIndex: chunk, body: `doc${doc}#${chunk}`, vector: base.map((value) => value + (next() - 0.5) * 1e-3) });
  }
  const emb = embedding({ model: "mock-8", dimensions: 8 });
  const { datasetId, table } = await datasetWith(rows, emb);
  const queryVector = vectorOf("@v:0.3,-0.2,0.5,0.1,-0.4,0.2,0.6,-0.1", 8);
  const literal = `[${queryVector.join(",")}]`;
  // 계획이 HNSW 인덱스를 쓰는지(순차 스캔이면 ef_search 와 무관하다).
  const plan = await pool.query(`explain select id from "${table}" order by embedding <=> $1::vector limit 80`, [literal]);
  assert.match(plan.rows.map((row) => row["QUERY PLAN"]).join("\n"), /Index Scan using .*_hnsw/);
  // 대조: ef_search 40 이면 한도 80 을 줘도 40 행 이하만 나오고, 문서 수는 10 에 못 미친다.
  const client = await pool.connect();
  let controlRows: { doc_id: string }[];
  try {
    await client.query("begin");
    await client.query("select set_config('hnsw.ef_search', '40', true)");
    controlRows = (await client.query<{ doc_id: string }>(`select doc_id from "${table}" order by embedding <=> $1::vector limit 80`, [literal])).rows;
    await client.query("commit");
  } finally {
    client.release();
  }
  assert.ok(controlRows.length <= 40, `control rows ${controlRows.length}`);
  assert.ok(new Set(controlRows.map((row) => row.doc_id)).size < 10);
  const result = await searchDataset({ pool, model }, datasetId, "질의", { topK: 10, perDoc: 1 }, undefined, queryVector);
  assert.equal(result.hits.length, 10);
  assert.equal(new Set(result.hits.map((hit) => hit.docId)).size, 10);
  // ef_search 는 그 트랜잭션에만 걸렸다(연결에 남지 않는다).
  const after = await pool.query("show hnsw.ef_search");
  assert.equal(after.rows[0]["hnsw.ef_search"], "40");
});

test("MRL 2단계: 축소 컬럼 후보 topK × 8 → 전체 차원 재순위가 직접 계산과 같다", { skip: skipWithoutDatabase }, async () => {
  const { model, calls } = mockModel({ defaultModel: "ai-default", dims: { "mock-8": 8, "ai-default": 3 } });
  const next = random(99);
  const rows = Array.from({ length: 60 }, (_, index) => ({ docId: `d${index % 20}`, chunkIndex: Math.floor(index / 20), body: `r${index}`, vector: Array.from({ length: 8 }, () => next() * 2 - 1) }));
  const emb = embedding({ model: "mock-8", dimensions: 8, mrlDimensions: 4 });
  const { datasetId, table } = await datasetWith(rows, emb, false);
  const query = "@v:0.5,0.1,-0.3,0.7,0.2,-0.6,0.1,0.4";
  const result = await searchDataset({ pool, model }, datasetId, query, { topK: 3, perDoc: 1 });
  // 질의 임베딩은 활성 빌드 스냅샷의 모델(mock-8) · 질의 접두로 만든다.
  assert.equal(calls.models.at(-1), "mock-8");
  assert.ok(calls.texts.at(-1)!.startsWith("query: "));
  const q = vectorOf(`query: ${query}`, 8);
  const ids = (await pool.query<{ id: number; body: string }>(`select id::int as id, body from "${table}"`)).rows;
  const byBody = new Map(ids.map((row) => [row.body, row.id]));
  const expectedCandidates = rows
    .map((row) => ({ row, mrlScore: cosine(reduceMrl(row.vector, 4), reduceMrl(q, 4)), score: cosine(row.vector, q) }))
    .sort((a, b) => b.mrlScore - a.mrlScore)
    .slice(0, 24)
    .sort((a, b) => b.score - a.score)
    .map(({ row, score }) => ({ id: byBody.get(row.body) as number, docId: row.docId, sourceId: row.docId, chunkIndex: row.chunkIndex, title: row.docId, body: row.body, score: Number(score.toFixed(4)) }));
  const expected = pickHits([], expectedCandidates, { topK: 3, perDoc: 1, minScore: 0 });
  assert.deepEqual(result.hits.map((hit) => hit.id), expected.map((hit) => hit.id));
  result.hits.forEach((hit, index) => assert.ok(Math.abs((hit.score ?? 0) - (expected[index]!.score as number)) < 1e-3));
  assert.equal(result.mrlDimensions, 4);
});

test("활성 빌드 스냅샷 기준: 데이터셋 모델을 바꿔도 재빌드 전까지 적재 모델로 묻고, 차원이 다른 미리 만든 벡터는 쓰지 않는다", { skip: skipWithoutDatabase }, async () => {
  const { model, calls } = mockModel({ defaultModel: "ai-default", dims: { "mock-4": 4, "other-16": 16, "ai-default": 3 } });
  const { datasetId } = await datasetWith([{ docId: "a", body: "a", vector: [1, 0, 0, 0] }], embedding({}));
  await pool.query("update datasets set embedding = jsonb_set(embedding, '{model}', '\"other-16\"') where id = $1", [datasetId]);
  const result = await searchDataset({ pool, model }, datasetId, "@v:1,0,0,0", { topK: 1 }, undefined, Array.from({ length: 16 }, () => 0.25));
  assert.equal(calls.models.at(-1), "mock-4");
  assert.equal(result.model, "mock-4");
  assert.equal(result.hits[0]!.docId, "a");
  // 모델이 빈 값(옛 테이블 · 기록 없음)이면 AI 서버 설정 모델로 묻는다.
  const legacy = await datasetWith([{ docId: "b", body: "b", vector: [1, 0, 0] }], embedding({ model: "", dimensions: 3 }));
  const fallback = await searchDataset({ pool, model }, legacy.datasetId, "@v:1,0,0", { topK: 1 });
  assert.equal(fallback.model, "ai-default");
});

test("활성 빌드가 없으면 DatasetNotReady", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "mock-4", dims: { "mock-4": 4 } });
  const dataset = await saveDataset(pool, null, { name: "not-ready", source: { kind: "upload", uploadId: "u", files: ["f"] }, mapping: null, chunking: datasetChunkingDefaults, embedding: embedding({}) });
  await assert.rejects(searchDataset({ pool, model }, dataset.id, "질의", { topK: 3 }), DatasetNotReady);
  await assert.rejects(sampleChunks({ pool }, dataset.id, 5), DatasetNotReady);
});

test("표본 청크: 활성 빌드에서 id 순서로 고르게 n 개", { skip: skipWithoutDatabase }, async () => {
  const rows = Array.from({ length: 100 }, (_, index) => ({ docId: `d${index}`, body: `b${index}`, vector: [1, index / 100, 0, 0] }));
  const { datasetId } = await datasetWith(rows, embedding({}));
  const sample = await sampleChunks({ pool }, datasetId, 10);
  assert.equal(sample.length, 10);
  assert.deepEqual(sample.map((item) => item.docId), ["d0", "d10", "d20", "d30", "d40", "d50", "d60", "d70", "d80", "d90"]);
  assert.equal((await sampleChunks({ pool }, datasetId, 500)).length, 100);
});

test("기존 테이블 출처 검색: 행 하나를 문서 하나로 본다(doc_id = id, chunk_index = 0)", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "ai-default": 4 } });
  await pool.query("create table ds_search_legacy (id serial primary key, source_id text, title text not null, body text not null, embedding vector(4), embedding_mrl vector(2))");
  await pool.query("insert into ds_search_legacy (source_id, title, body, embedding, embedding_mrl) values ('s1', '같은', 'x', '[1,0,0,0]', '[1,0]'), ('s2', '같은', 'y', '[0.9,0.1,0,0]', '[1,0.1]'), (null, 't3', 'z', '[0,0,1,0]', '[0,0]')");
  const dataset = await saveDataset(pool, null, { name: "legacy-search", source: { kind: "table", table: "ds_search_legacy" }, mapping: null, chunking: datasetChunkingDefaults, embedding: embedding({ model: "" }) });
  const build = (await pool.query<{ id: number }>("insert into dataset_builds (dataset_id, status, snapshot, table_name) values ($1, 'ready', $2, 'ds_search_legacy') returning id", [dataset.id, { embedding: dataset.embedding }])).rows[0]!.id;
  await pool.query("update datasets set active_build_id = $2 where id = $1", [dataset.id, build]);
  const result = await searchDataset({ pool, model }, dataset.id, "@v:1,0,0,0", { topK: 3, perDoc: 1 });
  assert.deepEqual(result.hits.map((hit) => [hit.docId, hit.chunkIndex, hit.sourceId, hit.title]), [["1", 0, "s1", "같은"], ["2", 0, "s2", "같은"], ["3", 0, "", "t3"]]);
  assert.equal(result.mrlDimensions, 2);
  // 기존 테이블: 출처에 idColumn 을 선언하지 않으면 번호 참조를 하지 않는다(옛 경로가 idColumn 없을 때와 같다).
  await pool.query("insert into ds_search_legacy (source_id, title, body, embedding, embedding_mrl) values ('61', '무관한 61번 행', 'w', '[0,1,0,0]', '[0,1]')");
  const refQuery = "@v:1,0,0,0 질문 61 답이 뭐야";
  const off = await searchDataset({ pool, model }, dataset.id, refQuery, { topK: 1, perDoc: 1 });
  assert.deepEqual(off.hits.map((hit) => [hit.sourceId, hit.match ?? "vector"]), [["s1", "vector"]]);
  // idColumn: true 로 선언하고 다시 빌드하면(스냅샷) 옛 idColumn 조사원처럼 source_id 로 찾는다.
  const declared = (await pool.query<{ id: number }>("insert into dataset_builds (dataset_id, status, snapshot, table_name) values ($1, 'ready', $2, 'ds_search_legacy') returning id", [
    dataset.id,
    { embedding: dataset.embedding, source: { kind: "table", table: "ds_search_legacy", idColumn: true }, mapping: null }
  ])).rows[0]!.id;
  await pool.query("update datasets set active_build_id = $2 where id = $1", [dataset.id, declared]);
  const on = await searchDataset({ pool, model }, dataset.id, refQuery, { topK: 1, perDoc: 1 });
  assert.deepEqual(on.hits.map((hit) => [hit.sourceId, hit.match ?? "vector"]), [["61", "identifier"], ["s1", "vector"]]);
});
