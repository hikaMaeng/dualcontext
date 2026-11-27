import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type pg from "pg";
import { datasetChunkingDefaults, datasetEmbeddingDefaults, type DatasetBuild, type DatasetEmbedding, type DatasetInput } from "dualcontext_domain/common";
import type { HfClient } from "../../huggingface/index.js";
import type { ModelClient } from "../../model/index.js";
import { deleteDataset, getBuild, getDataset, DatasetInvalid, saveDataset } from "../model/index.js";
import { searchDataset } from "../search/index.js";
import { createTestSchema, fakeChunk, mockModel, skipWithoutDatabase, testDocument } from "../testing/index.js";
import type { DatasetContext, DatasetDocument, ReadOptions } from "../types.js";
import { createDatasetBuilder, embeddingProblem, laterStatus, vectorsCompatible, type BuildPorts } from "./index.js";

// 빌드 중단 · 재개 · 취소 · 전환 · 직전 테이블 보존 · 벡터 재사용(모의 임베딩 모델, 진짜 pgvector DB).
let pool: pg.Pool;
let drop: () => Promise<void>;

before(async () => {
  if (skipWithoutDatabase) return;
  ({ pool, drop } = await createTestSchema(`dc_dsbuild_${process.pid}`));
});
after(async () => {
  if (!skipWithoutDatabase) await drop();
});

const embedding = (over: Partial<DatasetEmbedding> = {}): DatasetEmbedding => ({ ...datasetEmbeddingDefaults, model: "mock-12", dimensions: 12, mrlDimensions: 4, documentPrefix: "doc: ", queryPrefix: "query: ", ...over });

let names = 0;
const input = (over: Partial<DatasetInput> = {}): DatasetInput => ({
  name: `ds-${(names += 1)}`,
  source: { kind: "upload", uploadId: "u1", files: ["a.md"] },
  mapping: null,
  chunking: { ...datasetChunkingDefaults },
  embedding: embedding(),
  ...over
});

const corpus = (count: number, version: Record<string, string> = {}) =>
  Array.from({ length: count }, (_, index) => {
    const id = `d${String(index).padStart(3, "0")}`;
    return testDocument(id, version[id] ?? `문서 ${id} 첫 문단 내용\n\n문서 ${id} 둘째 문단 내용\n\n문서 ${id} 셋째 문단`);
  });

/** 모의 출처 · 청킹. onDoc 은 문서를 내놓기 직전에 불린다(중단 · 취소 시점을 정한다). */
function ports(documents: DatasetDocument[], onDoc?: (index: number) => Promise<void> | void): Partial<BuildPorts> {
  return {
    async *readDocuments(_ctx, _input, options: ReadOptions) {
      let skipping = options.afterDocId !== undefined;
      for (const [index, document] of documents.entries()) {
        if (skipping) {
          if (document.docId === options.afterDocId) skipping = false;
          continue;
        }
        await onDoc?.(index);
        yield document;
      }
    },
    resolveRevision: async () => ({ kind: "files", files: [{ path: "a.md", size: 1, sha256: "x" }] }),
    countDocuments: async () => documents.length,
    counterFor: async () => ({ name: "mock-words", count: (text: string) => text.split(/\s+/).length }),
    chunkDocument: (document) => fakeChunk(document)
  };
}

const context = (model: ModelClient): DatasetContext => ({ pool, model, dataDir: tmpdir(), hf: {} as HfClient });

async function waitFinal(datasetId: number, buildId: number, timeoutMs = 20_000): Promise<DatasetBuild> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const build = (await getBuild(pool, datasetId, buildId)) as DatasetBuild;
    if (["ready", "failed", "cancelled"].includes(build.status)) return build;
    if (Date.now() > deadline) throw new Error(`build ${buildId} still ${build.status}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("condition not reached");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const tableExists = async (table: string) => (await pool.query("select to_regclass($1) as oid", [table])).rows[0].oid !== null;
const rowCount = async (table: string) => Number((await pool.query(`select count(*) as n from "${table}"`)).rows[0].n);

test("빌드 완료: 개수 분리 · 차원별 테이블 · HNSW(축소 컬럼) · 활성 전환 · 스냅샷 기록", { skip: skipWithoutDatabase }, async () => {
  const { model, calls } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 } });
  const documents = [...corpus(10), testDocument("empty", "   ")];
  const builder = createDatasetBuilder(context(model), { ports: ports(documents), batchChunks: 7, embedBatch: 5 });
  const dataset = await saveDataset(pool, null, input());
  const queued = await builder.start(dataset.id, {});
  assert.equal(queued.status, "queued");
  const build = await waitFinal(dataset.id, queued.id);
  assert.equal(build.status, "ready", build.error ?? "");
  // 읽은 문서(빈 문서 포함 11) · 만든 청크(10×3) · 저장한 벡터(테이블 행 수)를 따로 센다.
  assert.deepEqual(build.counts, { documentsRead: 11, chunksMade: 30, vectorsStored: 30, vectorsCopied: 0, documentsSkipped: 0 });
  assert.equal(build.table, `ds_u${dataset.id}_b${build.id}`);
  assert.equal(await rowCount(build.table as string), 30);
  assert.equal(build.snapshot.tokenizer, "mock-words");
  assert.deepEqual(build.revision, { kind: "files", files: [{ path: "a.md", size: 1, sha256: "x" }] });
  // 임베딩은 데이터셋 모델(pinned)로, 문서 접두를 붙여, 청크마다 한 번.
  assert.deepEqual([...new Set(calls.models)], ["mock-12"]);
  assert.equal(calls.texts.length, 30);
  assert.ok(calls.texts.every((text) => text.startsWith("doc: ")));
  const types = await pool.query("select attname, format_type(atttypid, atttypmod) as type from pg_attribute where attrelid = $1::regclass and attname like 'embedding%' order by attname", [build.table]);
  assert.deepEqual(types.rows, [{ attname: "embedding", type: "vector(12)" }, { attname: "embedding_mrl", type: "vector(4)" }]);
  const indexes = await pool.query("select indexdef from pg_indexes where schemaname = current_schema() and tablename = $1 and indexdef like '%hnsw%'", [build.table]);
  assert.equal(indexes.rows.length, 1);
  assert.match(indexes.rows[0].indexdef, /USING hnsw \(embedding_mrl vector_cosine_ops\)/);
  const saved = (await getDataset(pool, dataset.id))!;
  assert.equal(saved.activeBuildId, build.id);
  assert.equal(saved.readiness, "ready");
  // 시험 검색: 첫 문단과 같은 글로 물으면 그 청크가 1위(모의 모델은 같은 글 → 같은 벡터, 접두가 달라 점수는 1 미만).
  const result = await searchDataset({ pool, model }, dataset.id, "문서 d004 둘째 문단 내용", { topK: 3, perDoc: 1 });
  assert.equal(result.buildId, build.id);
  assert.equal(result.model, "mock-12");
  assert.equal(result.hits.length, 3);
  await builder.close();
});

test("차원별 테이블: MRL 없는 데이터셋은 전체 차원 컬럼에 HNSW, 2,000 초과 차원은 MRL 없이 거부", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-8": 8, "ai-default": 6 } });
  const builder = createDatasetBuilder(context(model), { ports: ports(corpus(3)) });
  const dataset = await saveDataset(pool, null, input({ embedding: embedding({ model: "mock-8", dimensions: 8, mrlDimensions: null }) }));
  const build = await waitFinal(dataset.id, (await builder.start(dataset.id, {})).id);
  assert.equal(build.status, "ready", build.error ?? "");
  const types = await pool.query("select format_type(atttypid, atttypmod) as type from pg_attribute where attrelid = $1::regclass and attname = 'embedding'", [build.table]);
  assert.equal(types.rows[0].type, "vector(8)");
  const indexes = await pool.query("select indexdef from pg_indexes where schemaname = current_schema() and tablename = $1 and indexdef like '%hnsw%'", [build.table]);
  assert.match(indexes.rows[0].indexdef, /USING hnsw \(embedding vector_cosine_ops\)/);
  assert.equal(Number((await pool.query(`select count(*) as n from "${build.table}" where embedding_mrl is not null`)).rows[0].n), 0);

  const big = await saveDataset(pool, null, input({ embedding: embedding({ model: "mock-8", dimensions: 3072, mrlDimensions: null }) }));
  await assert.rejects(builder.start(big.id, {}), (error: unknown) => error instanceof DatasetInvalid && /HNSW/.test(error.message));
  assert.match(embeddingProblem({ dimensions: 3072, mrlDimensions: null }) ?? "", /need MRL/);
  assert.equal(embeddingProblem({ dimensions: 3072, mrlDimensions: 1024 }), null);
  assert.match(embeddingProblem({ dimensions: 512, mrlDimensions: 1024 }) ?? "", /exceed/);
  await builder.close();
});

test("차원을 재지 않은 데이터셋은 빌드가 시험 임베딩으로 재고 데이터셋에도 기록한다", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-8": 8, "ai-default": 6 } });
  const builder = createDatasetBuilder(context(model), { ports: ports(corpus(2)) });
  const dataset = await saveDataset(pool, null, input({ embedding: embedding({ model: "mock-8", dimensions: null, mrlDimensions: null }) }));
  const build = await waitFinal(dataset.id, (await builder.start(dataset.id, {})).id);
  assert.equal(build.status, "ready", build.error ?? "");
  assert.equal(build.snapshot.embedding.dimensions, 8);
  assert.equal((await getDataset(pool, dataset.id))!.embedding.dimensions, 8);
  await builder.close();
});

test("중단 후 재개: 커밋한 배치는 다시 넣지 않고 개수를 두 번 세지 않으며 마지막에 ready", { skip: skipWithoutDatabase }, async () => {
  const { model, calls } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 } });
  const documents = corpus(20);
  const dataset = await saveDataset(pool, null, input());
  // 첫 프로세스: 12번째 문서를 내놓기 전에 서버가 내려간다(close = 종료 신호, 상태 · cursor 를 그대로 둔다).
  let first: ReturnType<typeof createDatasetBuilder> | null = null;
  let closing: Promise<void> | null = null;
  first = createDatasetBuilder(context(model), {
    ports: ports(documents, (index) => {
      if (index === 12 && !closing) closing = first!.close();
    }),
    batchChunks: 9
  });
  const started = await first.start(dataset.id, {});
  await waitFor(async () => closing !== null);
  await closing;
  const interrupted = (await getBuild(pool, dataset.id, started.id))!;
  assert.ok(!["ready", "failed", "cancelled"].includes(interrupted.status), `status ${interrupted.status}`);
  // 9 청크(3문서) 단위 커밋: 12번째 문서 전까지 4 배치 = 12 문서 · 36 청크.
  assert.deepEqual(interrupted.counts, { documentsRead: 12, chunksMade: 36, vectorsStored: 36, vectorsCopied: 0, documentsSkipped: 0 });
  const cursor = (await pool.query("select cursor from dataset_builds where id = $1", [started.id])).rows[0].cursor;
  assert.equal(cursor.afterDocId, "d011");
  assert.equal(await rowCount(interrupted.table as string), 36);
  const embeddedBefore = calls.texts.length;

  // 두 번째 프로세스: resume 이 cursor 다음 문서부터 이어 간다.
  const second = createDatasetBuilder(context(model), { ports: ports(documents), batchChunks: 9 });
  await second.resume();
  const build = await waitFinal(dataset.id, started.id);
  assert.equal(build.status, "ready", build.error ?? "");
  assert.deepEqual(build.counts, { documentsRead: 20, chunksMade: 60, vectorsStored: 60, vectorsCopied: 0, documentsSkipped: 0 });
  assert.equal(await rowCount(build.table as string), 60);
  const duplicates = await pool.query(`select doc_id, chunk_index from "${build.table}" group by 1, 2 having count(*) > 1`);
  assert.equal(duplicates.rows.length, 0);
  // 재개는 커밋한 36 청크를 다시 임베딩하지 않는다: 남은 8 문서 × 3 = 24 청크만.
  assert.equal(calls.texts.length - embeddedBefore, 24);
  await second.close();
});

test("재개해도 상태가 뒤로 가지 않는다(결함: 재시작 직후 embedding → parsing 으로 내려가 진행률이 줄었다)", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 } });
  const documents = corpus(20);
  const dataset = await saveDataset(pool, null, input());
  let first: ReturnType<typeof createDatasetBuilder> | null = null;
  let closing: Promise<void> | null = null;
  const firstStatuses: string[] = [];
  const statusNow = async (id: number) => (await pool.query<{ status: string }>("select status from dataset_builds where id = $1", [id])).rows[0]!.status;
  let buildId = 0;
  first = createDatasetBuilder(context(model), {
    ports: ports(documents, async (index) => {
      if (buildId > 0) firstStatuses.push(await statusNow(buildId));
      if (index === 12 && !closing) closing = first!.close();
    }),
    batchChunks: 9
  });
  buildId = (await first.start(dataset.id, {})).id;
  await waitFor(async () => closing !== null);
  await closing;
  const interrupted = await statusNow(buildId);
  assert.equal(interrupted, "embedding");
  // 같은 실행 안에서도 embedding 뒤에 chunking 으로 돌아가지 않는다.
  const order = ["queued", "fetching", "parsing", "chunking", "embedding", "indexing"];
  for (let i = 1; i < firstStatuses.length; i += 1) assert.ok(order.indexOf(firstStatuses[i] as string) >= order.indexOf(firstStatuses[i - 1] as string), firstStatuses.join(" → "));

  const resumed: string[] = [];
  const second = createDatasetBuilder(context(model), { ports: ports(documents, async () => void resumed.push(await statusNow(buildId))), batchChunks: 9 });
  await second.resume();
  const build = await waitFinal(dataset.id, buildId);
  assert.equal(build.status, "ready", build.error ?? "");
  assert.ok(resumed.length > 0);
  assert.deepEqual([...new Set(resumed)], ["embedding"], `재개 뒤 관측한 상태: ${resumed.join(", ")}`);
  assert.equal(laterStatus("embedding", "parsing"), "embedding");
  assert.equal(laterStatus("parsing", "chunking"), "chunking");
  assert.equal(laterStatus("ready", "parsing"), "ready", "진행 단계가 아닌 상태는 그대로");
  await second.close();
});

test("취소: 진행 중 빌드를 멈추고 그 테이블을 지우며 활성 빌드(직전 결과)는 그대로 검색된다", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 }, delayMs: 30 });
  const documents = corpus(30);
  const dataset = await saveDataset(pool, null, input());
  const firstBuilder = createDatasetBuilder(context(model), { ports: ports(corpus(2)), batchChunks: 6 });
  const firstBuild = await waitFinal(dataset.id, (await firstBuilder.start(dataset.id, {})).id);
  await firstBuilder.close();
  assert.equal(firstBuild.status, "ready");

  const builder = createDatasetBuilder(context(model), { ports: ports(documents), batchChunks: 6 });
  const running = await builder.start(dataset.id, {});
  await waitFor(async () => ((await getBuild(pool, dataset.id, running.id))?.counts.vectorsStored ?? 0) >= 6);
  const cancelled = await builder.cancel(dataset.id, running.id);
  assert.equal(cancelled?.status, "cancelled");
  assert.ok((cancelled?.counts.documentsRead ?? 0) < 30);
  assert.equal(cancelled?.table, null);
  assert.equal(await tableExists(`ds_u${dataset.id}_b${running.id}`), false);
  const saved = (await getDataset(pool, dataset.id))!;
  assert.equal(saved.activeBuildId, firstBuild.id);
  assert.equal(saved.readiness, "ready");
  assert.equal(await tableExists(firstBuild.table as string), true);
  const result = await searchDataset({ pool, model }, dataset.id, "문서 d001 첫 문단 내용", { topK: 2 });
  assert.equal(result.buildId, firstBuild.id);
  // 끝난 빌드는 취소할 수 없다.
  assert.equal(await builder.cancel(dataset.id, running.id), null);
  assert.equal(await builder.cancel(dataset.id, firstBuild.id), null);
  await builder.close();

  // 대기 중 빌드 취소: 시작 전에 cancelled 로 닫힌다.
  const idle = createDatasetBuilder(context(model), { ports: ports(documents) });
  await pool.query("insert into dataset_builds (dataset_id, snapshot, cursor) select $1, snapshot, '{\"resync\":true}' from dataset_builds where id = $2", [dataset.id, firstBuild.id]);
  const queuedId = (await pool.query("select max(id) as id from dataset_builds where dataset_id = $1", [dataset.id])).rows[0].id as number;
  assert.equal((await idle.cancel(dataset.id, queuedId))?.status, "cancelled");
});

test("다시 동기화 · 전환 · 보존: 해시 같은 청크는 벡터를 복사하고, 활성 + 직전 테이블만 남긴다", { skip: skipWithoutDatabase }, async () => {
  const { model, calls } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 } });
  const dataset = await saveDataset(pool, null, input());
  const run = async (documents: DatasetDocument[], resync = true) => {
    const builder = createDatasetBuilder(context(model), { ports: ports(documents), batchChunks: 8 });
    const build = await waitFinal(dataset.id, (await builder.start(dataset.id, { resync })).id);
    await builder.close();
    assert.equal(build.status, "ready", build.error ?? "");
    return build;
  };
  const b1 = await run(corpus(6));
  const before = calls.texts.length;
  // 문서 하나(d002)만 바뀐 두 번째 빌드: 바뀐 문서의 2 청크만 임베딩하고 나머지 15 청크는 복사한다.
  const b2 = await run(corpus(6, { d002: "바뀐 d002 첫 문단\n\n바뀐 d002 둘째 문단" }));
  assert.equal(calls.texts.length - before, 2);
  assert.deepEqual(b2.counts, { documentsRead: 6, chunksMade: 17, vectorsStored: 17, vectorsCopied: 15, documentsSkipped: 0 });
  // 복사한 벡터는 이전 빌드의 것과 같다.
  const same = await pool.query(`select count(*) as n from "${b1.table}" a join "${b2.table}" b using (doc_id, chunk_index) where a.embedding = b.embedding and a.embedding_mrl = b.embedding_mrl`);
  assert.equal(Number(same.rows[0].n), 15);
  let saved = (await getDataset(pool, dataset.id))!;
  assert.equal(saved.activeBuildId, b2.id);
  assert.equal(saved.previousBuildId, b1.id);
  assert.equal(await tableExists(b1.table as string), true);

  // resync: false 는 복사하지 않는다. 세 번째 빌드가 활성이 되면 첫 빌드 테이블을 지운다(활성 b3 + 직전 b2).
  const beforeFull = calls.texts.length;
  const b3 = await run(corpus(6), false);
  assert.equal(calls.texts.length - beforeFull, 18);
  assert.equal(b3.counts.vectorsCopied, 0);
  saved = (await getDataset(pool, dataset.id))!;
  assert.equal(saved.activeBuildId, b3.id);
  assert.equal(saved.previousBuildId, b2.id);
  assert.equal(await tableExists(b1.table as string), false);
  assert.equal((await getBuild(pool, dataset.id, b1.id))!.table, null);
  assert.equal(await tableExists(b2.table as string), true);

  // 임베딩 설정이 바뀌면(문서 접두) 복사하지 않는다.
  assert.equal(vectorsCompatible(b2.snapshot, { ...b2.snapshot, embedding: { ...b2.snapshot.embedding, documentPrefix: "other: " } }), false);
  assert.equal(vectorsCompatible(b2.snapshot, { ...b2.snapshot, chunking: { ...b2.snapshot.chunking, maxTokens: 256 } }), false);
  assert.equal(vectorsCompatible(b2.snapshot, b3.snapshot), true);
});

test("실패: 임베딩 오류면 failed 로 닫고 그 테이블을 지우며 활성 빌드는 그대로", { skip: skipWithoutDatabase }, async () => {
  let failing = false;
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 }, fail: () => failing });
  const dataset = await saveDataset(pool, null, input());
  const ok = createDatasetBuilder(context(model), { ports: ports(corpus(2)) });
  const b1 = await waitFinal(dataset.id, (await ok.start(dataset.id, {})).id);
  await ok.close();
  failing = true;
  const bad = createDatasetBuilder(context(model), { ports: ports(corpus(4)) });
  const b2 = await waitFinal(dataset.id, (await bad.start(dataset.id, {})).id);
  await bad.close();
  assert.equal(b2.status, "failed");
  assert.match(b2.error ?? "", /mock embedding failure/);
  assert.equal(b2.table, null);
  assert.equal(await tableExists(`ds_u${dataset.id}_b${b2.id}`), false);
  const saved = (await getDataset(pool, dataset.id))!;
  assert.equal(saved.activeBuildId, b1.id);
  assert.equal(saved.readiness, "ready");
  // 활성 빌드 없이 실패만 있으면 failed.
  const fresh = await saveDataset(pool, null, input());
  const lone = createDatasetBuilder(context(model), { ports: ports(corpus(1)) });
  await waitFinal(fresh.id, (await lone.start(fresh.id, {})).id);
  await lone.close();
  assert.equal((await getDataset(pool, fresh.id))!.readiness, "failed");
});

test("청크 상한을 넘으면 실패한다", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 } });
  const dataset = await saveDataset(pool, null, input({ limits: { maxChunks: 10 } }));
  const builder = createDatasetBuilder(context(model), { ports: ports(corpus(6)), batchChunks: 3 });
  const build = await waitFinal(dataset.id, (await builder.start(dataset.id, {})).id);
  await builder.close();
  assert.equal(build.status, "failed");
  assert.match(build.error ?? "", /chunk limit 10 exceeded/);
  assert.ok(build.counts.chunksMade <= 10);
});

test("동시 빌드 1개: 다른 데이터셋의 빌드는 queued 로 기다렸다가 이어서 끝나고, 같은 데이터셋은 열린 빌드를 돌려준다", { skip: skipWithoutDatabase }, async () => {
  const { model, calls } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 }, delayMs: 20 });
  const builder = createDatasetBuilder(context(model), { ports: ports(corpus(6)), batchChunks: 3, embedBatch: 3 });
  const a = await saveDataset(pool, null, input());
  const b = await saveDataset(pool, null, input());
  const buildA = await builder.start(a.id, {});
  const again = await builder.start(a.id, {});
  assert.equal(again.id, buildA.id);
  const buildB = await builder.start(b.id, {});
  await waitFor(async () => (await getBuild(pool, a.id, buildA.id))!.status === "embedding");
  assert.equal((await getBuild(pool, b.id, buildB.id))!.status, "queued");
  assert.equal((await getDataset(pool, b.id))!.readiness, "building");
  assert.equal((await waitFinal(a.id, buildA.id)).status, "ready");
  assert.equal((await waitFinal(b.id, buildB.id)).status, "ready");
  assert.equal(calls.maxActive, 1);
  await builder.close();
});

test("기존 테이블 출처: 형태 · 차원을 읽어 그 테이블을 활성 빌드로 등록하고, 데이터셋을 지워도 테이블은 남는다", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "ai-default": 6 } });
  await pool.query("create table ds_old_terms (id serial primary key, source_id text, title text not null, body text not null, embedding vector(6), embedding_mrl vector(3))");
  await pool.query("insert into ds_old_terms (source_id, title, body, embedding, embedding_mrl) values ('1', 't1', 'b1', '[1,0,0,0,0,0]', '[1,0,0]'), ('2', 't2', 'b2', '[0,1,0,0,0,0]', '[0,1,0]'), ('3', 't3', 'b3', null, null)");
  const dataset = await saveDataset(pool, null, input({ source: { kind: "table", table: "ds_old_terms" }, embedding: embedding({ model: "", dimensions: null, mrlDimensions: null }) }));
  assert.equal(dataset.embedding.dimensions, 6);
  assert.equal(dataset.embedding.mrlDimensions, 3);
  const builder = createDatasetBuilder(context(model), { ports: {} });
  const build = await waitFinal(dataset.id, (await builder.start(dataset.id, {})).id);
  assert.equal(build.status, "ready", build.error ?? "");
  assert.equal(build.table, "ds_old_terms");
  assert.deepEqual(build.revision, { kind: "table", rows: 3 });
  assert.deepEqual(build.counts, { documentsRead: 3, chunksMade: 3, vectorsStored: 2, vectorsCopied: 0, documentsSkipped: 0 });
  // 다시 등록(행 수 갱신)해도 같은 테이블: 직전 빌드로 밀려난 기록도 테이블을 지우지 않는다.
  await pool.query("insert into ds_old_terms (source_id, title, body, embedding, embedding_mrl) values ('4', 't4', 'b4', '[0,0,1,0,0,0]', '[0,0,1]')");
  await waitFinal(dataset.id, (await builder.start(dataset.id, {})).id);
  await waitFinal(dataset.id, (await builder.start(dataset.id, {})).id);
  assert.equal(await rowCount("ds_old_terms"), 4);
  await builder.close();
  assert.deepEqual(await deleteDataset(pool, dataset.id), { deleted: true });
  assert.equal(await tableExists("ds_old_terms"), true);
  assert.equal(await rowCount("ds_old_terms"), 4);
  // 빌드 테이블 이름은 기존 테이블 출처가 될 수 없다. 형태가 아닌 테이블도 거부한다.
  await assert.rejects(saveDataset(pool, null, input({ source: { kind: "table", table: "ds_u1_b1" } })), DatasetInvalid);
  await pool.query("create table ds_not_vector (id serial primary key, title text, body text)");
  await assert.rejects(saveDataset(pool, null, input({ source: { kind: "table", table: "ds_not_vector" } })), DatasetInvalid);
});

test("데이터셋 삭제: 조사원이 참조하면 막고, 아니면 빌드 테이블까지 지운다", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 } });
  const dataset = await saveDataset(pool, null, input());
  const builder = createDatasetBuilder(context(model), { ports: ports(corpus(2)) });
  const build = await waitFinal(dataset.id, (await builder.start(dataset.id, {})).id);
  await builder.close();
  await pool.query("insert into researchers (name, type, config) values ('참조 조사원', 'pgvector', $1)", [{ datasetId: dataset.id, topK: 3 }]);
  const blocked = await deleteDataset(pool, dataset.id);
  assert.equal(blocked.deleted, false);
  assert.deepEqual(!blocked.deleted && blocked.usedBy.map((item) => item.name), ["참조 조사원"]);
  assert.equal(await tableExists(build.table as string), true);
  await pool.query("delete from researchers where name = '참조 조사원'");
  assert.deepEqual(await deleteDataset(pool, dataset.id), { deleted: true });
  assert.equal(await tableExists(build.table as string), false);
  assert.equal(await getDataset(pool, dataset.id), null);
});

test("사용량: 빌드의 임베딩 호출이 usage(단계 dataset-build)로 남고 재개한 실행까지 합친다", { skip: skipWithoutDatabase }, async () => {
  const { model, calls } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 } });
  const documents = corpus(9);
  const dataset = await saveDataset(pool, null, input());
  let closing: Promise<void> | null = null;
  const first: ReturnType<typeof createDatasetBuilder> = createDatasetBuilder(context(model), {
    ports: ports(documents, (index) => {
      if (index === 6 && !closing) closing = first.close();
    }),
    batchChunks: 6,
    embedBatch: 3
  });
  const started = await first.start(dataset.id, {});
  await waitFor(async () => closing !== null);
  await closing;
  const partial = (await getBuild(pool, dataset.id, started.id))!;
  assert.equal(partial.usage?.entries[0]?.calls, calls.requests);
  const second = createDatasetBuilder(context(model), { ports: ports(documents), batchChunks: 6, embedBatch: 3 });
  await second.resume();
  const build = await waitFinal(dataset.id, started.id);
  await second.close();
  assert.equal(build.status, "ready", build.error ?? "");
  assert.equal(build.errorCode, null);
  const entries = build.usage?.entries ?? [];
  assert.deepEqual(entries.map((entry) => [entry.stage, entry.kind, entry.model]), [["dataset-build", "embedding", "mock-12"]]);
  // 두 실행의 요청이 모두 들어 있다(앞 실행 + 재개 실행).
  assert.equal(entries[0]!.calls, calls.requests);
  assert.ok(calls.requests > (partial.usage?.entries[0]?.calls ?? 0));
  assert.equal(build.usage?.requests.length, calls.requests);
});

test("오류 코드: 임베딩 · 차원 불일치 · 토크나이저 · 청크 상한 · 테이블 형태 실패마다 errorCode 를 남긴다", { skip: skipWithoutDatabase }, async () => {
  const run = async (over: Partial<DatasetInput>, portsOver: Partial<BuildPorts> = {}, fail = false) => {
    const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 }, fail: () => fail });
    const dataset = await saveDataset(pool, null, input(over));
    const builder = createDatasetBuilder(context(model), { ports: { ...ports(corpus(4)), ...portsOver }, batchChunks: 3 });
    const build = await waitFinal(dataset.id, (await builder.start(dataset.id, {})).id);
    await builder.close();
    assert.equal(build.status, "failed");
    return build;
  };
  assert.equal((await run({}, {}, true)).errorCode, "embedding");
  assert.equal((await run({ embedding: embedding({ dimensions: 10, mrlDimensions: null }) })).errorCode, "embedding-dimensions");
  assert.equal(
    (
      await run({}, {
        counterFor: async () => {
          throw new Error("tokenizer.json not found");
        }
      })
    ).errorCode,
    "tokenizer"
  );
  assert.equal((await run({ limits: { maxChunks: 4 } })).errorCode, "chunk-limit");
  const failed = await run({ embedding: embedding({ model: "unknown-model", dimensions: 12 }) });
  assert.equal(failed.errorCode, "embedding");
  assert.match(failed.error ?? "", /unknown/);

  const { model } = mockModel({ defaultModel: "ai-default", dims: { "ai-default": 6 } });
  await pool.query("create table ds_shape_changes (id serial primary key, source_id text, title text not null, body text not null, embedding vector(6))");
  const dataset = await saveDataset(pool, null, input({ source: { kind: "table", table: "ds_shape_changes" } }));
  await pool.query("alter table ds_shape_changes drop column embedding");
  const builder = createDatasetBuilder(context(model), { ports: {} });
  const build = await waitFinal(dataset.id, (await builder.start(dataset.id, {})).id);
  await builder.close();
  assert.deepEqual([build.status, build.errorCode], ["failed", "not-fixed-shape"]);
});

test("재개 한도: 같은 위치에서 3번 죽으면(토크나이저 단계 포함) 다음 시작은 crash-loop 로 실패하고, 정상 종료는 세지 않는다", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 } });
  const documents = corpus(3);
  const dataset = await saveDataset(pool, null, input());
  const attempts = async (buildId: number) => (await pool.query("select attempts from dataset_builds where id = $1", [buildId])).rows[0].attempts as number;
  // 프로세스가 죽는 것을 흉내: 토크나이저 내려받기에서 영영 돌아오지 않는 빌더를 버리고 새 빌더로 resume 한다.
  const hang: Partial<BuildPorts> = { ...ports(documents), counterFor: () => new Promise<never>(() => undefined) };
  const crashed = createDatasetBuilder(context(model), { ports: hang });
  const build = await crashed.start(dataset.id, {});
  await waitFor(async () => (await attempts(build.id)) === 1);
  for (const expected of [2, 3]) {
    await createDatasetBuilder(context(model), { ports: hang }).resume();
    await waitFor(async () => (await attempts(build.id)) === expected);
  }
  const last = createDatasetBuilder(context(model), { ports: ports(documents) });
  await last.resume();
  const final = await waitFinal(dataset.id, build.id);
  assert.deepEqual([final.status, final.errorCode], ["failed", "crash-loop"]);
  assert.match(final.error ?? "", /3 times at the same position \(start\)/);
  assert.equal(await tableExists(`ds_u${dataset.id}_b${build.id}`), false);
  await last.close();

  // 정상 종료(배포 · 재시작)는 시도를 되돌린다: 같은 위치에서 네 번 멈췄다가 다섯 번째에 끝까지 간다.
  const other = await saveDataset(pool, null, input());
  const waiting: Partial<BuildPorts> = {
    ...ports(documents),
    counterFor: (_hf, _tokenizer, signal) => new Promise<never>((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason)))
  };
  const opener = createDatasetBuilder(context(model), { ports: waiting });
  const opened = await opener.start(other.id, {});
  await waitFor(async () => (await attempts(opened.id)) === 1);
  await opener.close();
  assert.equal(await attempts(opened.id), 0);
  for (let round = 0; round < 3; round += 1) {
    const builder = createDatasetBuilder(context(model), { ports: waiting });
    await builder.resume();
    await waitFor(async () => (await attempts(opened.id)) === 1);
    await builder.close();
    assert.equal(await attempts(opened.id), 0);
  }
  const finisher = createDatasetBuilder(context(model), { ports: ports(documents) });
  await finisher.resume();
  assert.equal((await waitFinal(other.id, opened.id)).status, "ready");
  await finisher.close();
});

test("취소와 활성화의 틈: 적재가 끝나기 직전 취소 요청이 들어오면 활성화하지 않고 cancelled 로 닫는다", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 } });
  const dataset = await saveDataset(pool, null, input());
  const ok = createDatasetBuilder(context(model), { ports: ports(corpus(2)) });
  const b1 = await waitFinal(dataset.id, (await ok.start(dataset.id, {})).id);
  await ok.close();
  const documents = corpus(4);
  let buildId = 0;
  // 마지막 문서 직전에 다른 요청이 취소를 기록한다(빌더의 cancel 을 거치지 않아 진행 중인 실행은 신호를 받지 못한다).
  const builder = createDatasetBuilder(context(model), {
    ports: ports(documents, async (index) => {
      if (index === documents.length - 1) await pool.query("update dataset_builds set cancel_requested = true where id = $1", [buildId]);
    })
  });
  buildId = (await builder.start(dataset.id, {})).id;
  const build = await waitFinal(dataset.id, buildId);
  await builder.close();
  assert.equal(build.status, "cancelled");
  assert.equal(build.table, null);
  const saved = (await getDataset(pool, dataset.id))!;
  assert.equal(saved.activeBuildId, b1.id);
  assert.equal(await tableExists(b1.table as string), true);
});

test("보존: 같은 데이터셋을 거듭 빌드해도 활성 테이블은 지워지지 않고 직전 1개만 남으며, 실패한 빌드도 둘을 건드리지 않는다", { skip: skipWithoutDatabase }, async () => {
  const { model } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12, "ai-default": 6 } });
  const dataset = await saveDataset(pool, null, input());
  const builds: DatasetBuild[] = [];
  for (let round = 0; round < 4; round += 1) {
    const builder = createDatasetBuilder(context(model), { ports: ports(corpus(2 + round)) });
    builds.push(await waitFinal(dataset.id, (await builder.start(dataset.id, {})).id));
    await builder.close();
    const saved = (await getDataset(pool, dataset.id))!;
    const active = builds[builds.length - 1]!;
    assert.equal(saved.activeBuildId, active.id);
    assert.equal(await tableExists(active.table as string), true);
    assert.equal(await rowCount(active.table as string), (2 + round) * 3);
    // 끝난(활성) 빌드는 취소할 수 없다.
    assert.equal(await builder.cancel(dataset.id, active.id), null);
  }
  const live = await Promise.all(builds.map((build) => tableExists(`ds_u${dataset.id}_b${build.id}`)));
  assert.deepEqual(live, [false, false, true, true]);
  const { model: failing } = mockModel({ defaultModel: "ai-default", dims: { "mock-12": 12 }, fail: () => true });
  const bad = createDatasetBuilder(context(failing), { ports: ports(corpus(2)) });
  assert.equal((await waitFinal(dataset.id, (await bad.start(dataset.id, { resync: false })).id)).status, "failed");
  await bad.close();
  assert.deepEqual(await Promise.all(builds.slice(2).map((build) => tableExists(build.table as string))), [true, true]);
});
