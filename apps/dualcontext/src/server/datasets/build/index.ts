// 적재 작업(담당 D): queued → fetching → parsing → chunking → embedding → indexing → ready / failed / cancelled.
// 동시 빌드 1개, 나머지는 대기. 배치 단위로 커밋하고 cursor 로 이어 간다. 재시작하면 resume() 이 중단된 빌드를 이어 간다.
// 성공하면 활성 빌드를 바꾸고 테이블은 활성 + 직전 1개만 남긴다. 실패 · 취소 테이블은 빌드 종료 때 지운다.
// 기존 테이블 출처는 문서를 읽지 않는다: 테이블 형태 · 차원을 확인하고 그 테이블을 활성 빌드로 등록한다(테이블은 절대 지우지 않는다).
// 상태: 진행 중인 빌드 하나의 AbortController(current). 키 = buildId, 범위 · 수명 = 프로세스 · 빌드 하나, 상한 = 1, 비우는 쪽 = 빌드 종료 시 이 모듈.
// 개수(dataset_builds): documents_read · chunks_made 는 cursor 와 한 문장에서 함께 늘려 재개 때 두 번 세지 않는다.
// vectors_stored 는 실제로 넣은 행 수(insert 의 rowCount, 끝나면 테이블 행 수로 맞춘다), vectors_copied 는 그중 이전 빌드에서 복사한 수.
// 사용량: 실행(runOne)마다 장부 하나(키 · 범위 · 수명 = 그 실행, 상한 = 장부의 maxRequests, 비우는 쪽 = 실행이 끝나면 close). 배치마다 앞 실행들의 사용량과 합쳐 usage 에 쓴다.
// 재개 한도: 실행을 시작할 때 cursor 위치가 직전 시작과 같으면 attempts 를 하나 올린다(정상 종료는 되돌린다). maxAttempts 를 넘으면 crash-loop 로 실패한다:
// 문서 하나가 프로세스를 죽이는(메모리 부족) 경우 · 토크나이저를 받다 죽는 경우에도 재시작이 끝없이 반복되지 않게.
import type pg from "pg";
import {
  maxIndexedDimensions,
  type DatasetBuild,
  type DatasetBuildRequest,
  type DatasetBuildSnapshot,
  type DatasetBuildStatus,
  type DatasetEmbedding,
  type RunUsage,
  type SourceRevision
} from "dualcontext_domain/common";
import { isAbort, throwIfAborted } from "../../collect/abort/index.js";
import { createLedger } from "../../tokens/ledger/index.js";
import { reduceMrl } from "../../collect/pgvector/index.js";
import { withUsage } from "../../tokens/scope/index.js";
import { chunkDocument, type ChunkContext } from "../chunk/index.js";
import { createSentenceEmbedder } from "../chunk-embedder/index.js";
import { datasetModel, embedDocuments, probeDimensions, resolvedModelName } from "../embedding/index.js";
import { DatasetInvalid, finalStatuses, getBuild, getDataset } from "../model/index.js";
import { ensureFreeSpace } from "../sources/disk/index.js";
import { countDocuments, readDocuments, resolveRevision } from "../sources/index.js";
import {
  buildTableName,
  countRows,
  createBuildTable,
  createVectorIndex,
  describeVectorTable,
  dropBuildTable,
  insertChunks,
  isBuildTable,
  reusableVectors,
  reuseKey
} from "../store/index.js";
import { counterFor } from "../tokenizer/index.js";
import type { DatasetChunk, DatasetContext, DatasetDocument } from "../types.js";
import { BuildError, embeddingFailure, errorCodeOf } from "./errors.js";
import { mergeUsage } from "./usage.js";

/** 같은 cursor 위치에서 실행을 시작할 수 있는 횟수(출발값, 측정값 아님). 넘으면 crash-loop 로 실패한다. */
export const maxResumeAttempts = 3;

export type DatasetBuilder = {
  /** 새 빌드를 큐에 넣고 바로 돌려준다(queued). 빈 자리가 있으면 시작한다. 그 데이터셋에 열린 빌드가 이미 있으면 그것을 돌려준다. */
  start: (datasetId: number, request: DatasetBuildRequest) => Promise<DatasetBuild>;
  /** 취소 요청. 없거나 끝난 빌드면 null. 진행 중이면 현재 배치가 멈출 때까지 기다린다. */
  cancel: (datasetId: number, buildId: number) => Promise<DatasetBuild | null>;
  /** 서버 시작 때: 중단된 빌드(최종 상태가 아닌 것)를 cursor 부터 이어 간다. 기다리지 않아도 된다. */
  resume: () => Promise<void>;
  /** 종료: 진행 중 빌드를 멈추고(다음 시작 때 이어 간다) 기다린다. */
  close: () => Promise<void>;
};

/** 출처 · 토크나이저 · 청킹(다른 담당의 모듈). 시험은 모의 구현을 넣는다. */
export type BuildPorts = {
  readDocuments: typeof readDocuments;
  resolveRevision: typeof resolveRevision;
  countDocuments: typeof countDocuments;
  counterFor: typeof counterFor;
  chunkDocument: typeof chunkDocument;
};

export type BuilderOptions = {
  ports?: Partial<BuildPorts>;
  /** 한 번에 커밋하는 청크 수(이 수를 넘는 문서까지 모아 문서 경계에서 커밋한다). 기본 64. */
  batchChunks?: number;
  /** 임베딩 요청 하나에 보내는 글 수. 기본 32. */
  embedBatch?: number;
  /** 같은 위치에서의 실행 시작 한도. 기본 maxResumeAttempts. */
  maxAttempts?: number;
};

/** 빌드 행의 재개 정보. afterDocId = 마지막으로 커밋한 문서, reuseFrom = 벡터를 복사할 이전 빌드 테이블(처음 실행 때 정한다). */
type Cursor = { resync: boolean; afterDocId?: string; reuseFrom?: string | null };

type BuildRow = {
  id: number;
  dataset_id: number;
  status: DatasetBuildStatus;
  snapshot: DatasetBuildSnapshot;
  revision: SourceRevision | null;
  cursor: Cursor | null;
  table_name: string | null;
  expected_documents: number | null;
  cancel_requested: boolean;
  chunks_made: number;
  usage: RunUsage | null;
};

const buildRowColumns = "id, dataset_id, status, snapshot, revision, cursor, table_name, expected_documents, cancel_requested, chunks_made, usage";

/** 빌드가 멈춘 이유(취소 · 종료). 그 밖의 오류는 실패다. */
class Stopped extends Error {}

/** 청크 · 임베딩 설정이 같아 이전 빌드의 벡터를 그대로 쓸 수 있는지(내용 해시는 청크마다 store 가 비교한다). */
export function vectorsCompatible(previous: DatasetBuildSnapshot, next: DatasetBuildSnapshot): boolean {
  const embeddingKey = (embedding: DatasetEmbedding) => JSON.stringify([embedding.model, embedding.dimensions, embedding.mrlDimensions, embedding.documentPrefix]);
  return JSON.stringify(previous.chunking) === JSON.stringify(next.chunking) && embeddingKey(previous.embedding) === embeddingKey(next.embedding) && previous.tokenizer === next.tokenizer;
}

/** 진행 단계 순서. 읽기 · 청킹 · 임베딩은 배치 단위로 함께 흐르므로 상태는 지금까지 도달한 가장 늦은 단계를 보인다. */
const progressOrder: readonly DatasetBuildStatus[] = ["queued", "fetching", "parsing", "chunking", "embedding", "indexing"];

/** 두 진행 상태 중 늦은 쪽(진행 표시가 뒤로 가지 않게). 진행 단계가 아닌 상태는 그대로 둔다. */
export function laterStatus(current: DatasetBuildStatus, next: DatasetBuildStatus): DatasetBuildStatus {
  const a = progressOrder.indexOf(current);
  const b = progressOrder.indexOf(next);
  if (a < 0) return current;
  return b > a ? next : current;
}

/** 임베딩 설정 검사(HNSW 2,000 차원 한도). 차원을 아직 모르면 MRL 값만 본다. */
export function embeddingProblem(embedding: Pick<DatasetEmbedding, "dimensions" | "mrlDimensions">): string | null {
  const { dimensions, mrlDimensions } = embedding;
  if (mrlDimensions !== null && (!Number.isInteger(mrlDimensions) || mrlDimensions < 1 || mrlDimensions > maxIndexedDimensions)) return `MRL dimensions must be an integer from 1 to ${maxIndexedDimensions}`;
  if (dimensions === null) return null;
  if (mrlDimensions !== null && mrlDimensions > dimensions) return "MRL dimensions must not exceed the model dimensions";
  if (mrlDimensions === null && dimensions > maxIndexedDimensions) return `model dimensions above ${maxIndexedDimensions} need MRL dimensions (HNSW limit)`;
  return null;
}

/** 서버가 하나 만든다. 만들 때는 아무것도 시작하지 않는다(resume 을 불러야 이어 간다). */
export function createDatasetBuilder(ctx: DatasetContext, options: BuilderOptions = {}): DatasetBuilder {
  const ports: BuildPorts = { readDocuments, resolveRevision, countDocuments, counterFor, chunkDocument, ...options.ports };
  const batchChunks = options.batchChunks ?? 64;
  const embedBatch = options.embedBatch ?? 32;
  const maxAttempts = options.maxAttempts ?? maxResumeAttempts;
  const { pool } = ctx;

  let current: { buildId: number; controller: AbortController; reason: "cancel" | "shutdown" | null; done: Promise<void> } | null = null;
  let loop: Promise<void> | null = null;
  let again = false;
  let closed = false;

  const loadRow = async (buildId: number): Promise<BuildRow | null> =>
    (await pool.query<BuildRow>(`select ${buildRowColumns} from dataset_builds where id = $1`, [buildId])).rows[0] ?? null;

  const setStatus = (buildId: number, status: DatasetBuildStatus) => pool.query("update dataset_builds set status = $2 where id = $1 and status <> $2", [buildId, status]);

  /** 활성 빌드 + 직전 1개만 테이블을 남긴다. 빌드 테이블이 아닌 것(기존 테이블)은 지우지 않고 기록도 남긴다. */
  async function retain(datasetId: number) {
    const { rows } = await pool.query<{ id: number; table_name: string }>(
      `select b.id, b.table_name from dataset_builds b join datasets d on d.id = b.dataset_id
        where b.dataset_id = $1 and b.table_name is not null and b.id is distinct from d.active_build_id and b.id is distinct from d.previous_build_id
          and b.status in ('ready', 'failed', 'cancelled')`,
      [datasetId]
    );
    for (const row of rows) {
      if (await dropBuildTable(pool, row.table_name)) await pool.query("update dataset_builds set table_name = null where id = $1", [row.id]);
    }
  }

  /**
   * 성공: 한 트랜잭션에서 빌드를 ready 로 닫고 활성 빌드를 바꾼다(이전 활성 → 직전). 빌드가 그 사이 취소 요청 · 최종 상태가 됐으면(큐에서 꺼낸 뒤의 취소)
   * 바뀐 행이 없으므로 활성화하지 않고 멈춘다. 보존 정리의 실패는 기록만 한다(활성이 된 빌드를 실패로 되돌려 그 테이블을 지우지 않게).
   */
  async function activate(row: BuildRow, usage: RunUsage | null) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const dataset = await client.query("select id from datasets where id = $1 for update", [row.dataset_id]);
      if (dataset.rowCount === 0) throw new BuildError("dataset-deleted", "dataset was deleted during the build");
      const closed = await client.query(
        `update dataset_builds set status = 'ready', error = null, error_code = null, finished_at = now(), usage = coalesce($2, usage)
          where id = $1 and status not in ('ready', 'failed', 'cancelled') and not cancel_requested`,
        [row.id, usage === null ? null : JSON.stringify(usage)]
      );
      if (closed.rowCount !== 1) throw new Stopped("build was cancelled or closed before activation");
      await client.query(
        `update datasets set previous_build_id = case when active_build_id = $2 then previous_build_id else active_build_id end, active_build_id = $2, updated_at = now() where id = $1`,
        [row.dataset_id, row.id]
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    await retain(row.dataset_id).catch((error: unknown) => console.error(`dataset ${row.dataset_id} table retention failed: ${error instanceof Error ? error.message : String(error)}`));
  }

  /** 실패 · 취소: 최종 상태로 닫고 이 빌드의 테이블(빌드 테이블만)을 지운다. */
  // 테이블을 먼저 지우고 상태 · table_name 을 한 문장으로 닫는다(최종 상태를 본 쪽이 지워질 테이블을 보지 않게). 테이블 이름이 기록되기 전에 실패했어도 만들어졌을 수 있는 이름을 지운다.
  // 데이터셋이 그 사이 지워져 빌드 행이 없어도 이 빌드의 테이블 이름은 지운다.
  // 활성 · 직전 빌드는 닫지도 지우지도 않는다(이미 활성이 된 뒤의 오류가 활성 테이블을 지우지 않게).
  async function finish(buildId: number, datasetId: number, status: "failed" | "cancelled", error: string | null, code: string | null = null, usage: RunUsage | null = null) {
    const { rows } = await pool.query<{ table_name: string | null; protected: boolean }>(
      `select table_name, exists (select 1 from datasets d where d.active_build_id = $1 or d.previous_build_id = $1) as protected from dataset_builds where id = $1`,
      [buildId]
    );
    if (rows[0]?.protected) return;
    const dropped = await dropBuildTable(pool, rows[0]?.table_name ?? buildTableName(datasetId, buildId));
    await pool.query(
      `update dataset_builds set status = $2, error = $3, error_code = $5, usage = coalesce($6, usage), finished_at = now(), cancel_requested = cancel_requested or $2 = 'cancelled',
         table_name = case when $4 then null else table_name end where id = $1`,
      [buildId, status, error, dropped, code, usage === null ? null : JSON.stringify(usage)]
    );
  }

  /** 기존 테이블 출처: 형태 · 차원을 확인하고 그 테이블을 활성 빌드로 등록한다. */
  async function registerTable(row: BuildRow, table: string, usage: () => RunUsage | null) {
    const shape = await describeVectorTable(pool, table);
    if (!shape || isBuildTable(table)) throw new BuildError("not-fixed-shape", `table ${table} does not have the fixed column shape`);
    const embedding = { ...row.snapshot.embedding, dimensions: shape.dimensions, mrlDimensions: shape.mrlDimensions };
    const stored = Number((await pool.query<{ count: string }>(`select count(embedding) as count from "${table}"`)).rows[0]?.count ?? 0);
    await pool.query(
      `update dataset_builds set status = 'indexing', table_name = $2, revision = $3, snapshot = $4, documents_read = $5, chunks_made = $5, vectors_stored = $6, expected_documents = $5 where id = $1`,
      [row.id, table, JSON.stringify({ kind: "table", rows: shape.rows } satisfies SourceRevision), JSON.stringify({ ...row.snapshot, embedding }), shape.rows, stored]
    );
    await activate(row, usage());
  }

  async function execute(row: BuildRow, signal: AbortSignal, usage: () => RunUsage | null) {
    // 큐에서 꺼낸 사이에 취소 · 삭제됐으면 시작하지 않는다(최종 상태를 되돌리지 않는다).
    const started = await pool.query(
      "update dataset_builds set status = case when status = 'queued' then 'fetching' else status end, started_at = coalesce(started_at, now()) where id = $1 and status not in ('ready', 'failed', 'cancelled')",
      [row.id]
    );
    if (started.rowCount === 0) throw new Stopped("build is no longer open");
    // 재개 한도: 직전 시작과 같은 위치에서 다시 시작하면 한 번 더 센다.
    const position = row.cursor?.afterDocId ?? "";
    const attempt = await pool.query<{ attempts: number }>(
      `update dataset_builds set attempts = case when attempt_cursor is not distinct from $2 then attempts + 1 else 1 end, attempt_cursor = $2 where id = $1 returning attempts`,
      [row.id, position]
    );
    const attempts = attempt.rows[0]?.attempts ?? 1;
    if (attempts > maxAttempts) throw new BuildError("crash-loop", `build restarted ${attempts - 1} times at the same position (${position === "" ? "start" : `after ${position}`}) without progress`);
    const source = row.snapshot.source;
    if (source.kind === "table") return registerTable(row, source.table, usage);

    let snapshot = row.snapshot;
    const cursor: Cursor = row.cursor ?? { resync: true };
    // 남은 디스크가 예비분보다 적으면 시작하지 않는다(적재 중 데이터베이스가 멈추지 않게).
    await ensureFreeSpace(ctx.dataDir, 0);
    // revision 은 처음 실행 때 고정한다(재개는 같은 데이터를 읽는다). 폴더 탐색은 여기서 한 번뿐: 예상 수 · 문서 읽기 · 재개는 revision 의 목록을 쓴다.
    const revision = row.revision ?? (await ports.resolveRevision(ctx, source, signal, snapshot.limits));
    const expected = row.expected_documents ?? (await ports.countDocuments(ctx, source, signal, snapshot.limits, revision).catch(() => null));
    await pool.query("update dataset_builds set revision = $2, expected_documents = $3 where id = $1", [row.id, JSON.stringify(revision), expected]);
    throwIfAborted(signal);

    const counter = await ports.counterFor(ctx.hf, snapshot.chunking.tokenizer, signal).catch((error: unknown) => {
      throw isAbort(error) || signal.aborted ? error : new BuildError("tokenizer", error instanceof Error ? error.message : String(error));
    });
    // 차원을 아직 재지 않았으면 여기서 잰다(데이터셋에도 기록해 화면이 보이게 한다).
    let embedding = snapshot.embedding;
    if (embedding.dimensions === null) {
      const probed = await withUsage({ stage: "dataset-build" }, () => probeDimensions(ctx.model.background(), embedding.model, embedding.documentPrefix)).catch((error: unknown) => {
        throw embeddingFailure(error);
      });
      embedding = { ...embedding, dimensions: probed.dimensions };
      await pool.query(`update datasets set embedding = jsonb_set(embedding, '{dimensions}', to_jsonb($2::int)) where id = $1 and embedding ->> 'dimensions' is null`, [row.dataset_id, probed.dimensions]);
    }
    const problem = embeddingProblem(embedding);
    if (problem) throw new BuildError("invalid-embedding", problem);
    snapshot = { ...snapshot, embedding, tokenizer: counter.name };
    const dimensions = embedding.dimensions as number;
    const mrl = embedding.mrlDimensions;

    // 벡터를 복사할 이전 빌드: 처음 실행 때 활성 빌드가 같은 청킹 · 임베딩 설정이면 그 테이블(resync: false 면 쓰지 않는다).
    if (cursor.reuseFrom === undefined) {
      const { rows } = await pool.query<{ table_name: string | null; snapshot: DatasetBuildSnapshot }>(
        "select b.table_name, b.snapshot from datasets d join dataset_builds b on b.id = d.active_build_id where d.id = $1",
        [row.dataset_id]
      );
      const active = rows[0];
      cursor.reuseFrom = cursor.resync && active?.table_name && isBuildTable(active.table_name) && vectorsCompatible(active.snapshot, snapshot) ? active.table_name : null;
    }
    const table = buildTableName(row.dataset_id, row.id);
    await createBuildTable(pool, table, dimensions, mrl);
    // 상태는 뒤로 가지 않는다(재개 때 embedding → parsing 으로 내려가 진행 표시가 줄지 않게): 지금보다 앞 단계일 때만 parsing 으로 올린다.
    await pool.query(
      `update dataset_builds set snapshot = $2, table_name = $3, cursor = $4, status = case when status in ('queued', 'fetching') then 'parsing' else status end where id = $1`,
      [row.id, JSON.stringify(snapshot), table, JSON.stringify(cursor)]
    );

    const model = await datasetModel(ctx.model.forRun({ runKey: `dataset-build-${row.id}`, signal }), embedding, { background: true });
    // 의미 청킹: 같은 고정 모델(background)로 문장 임베딩. 실패는 embedding 실패로 빌드를 멈춘다(청크를 다르게 만들지 않는다). 벡터는 내용 해시 캐시로 재사용.
    const sentenceEmbedder = snapshot.chunking.method === "semantic" ? createSentenceEmbedder(model, await resolvedModelName(ctx.model, embedding), embedding.documentPrefix) : null;
    const chunkContext: ChunkContext = sentenceEmbedder
      ? {
          signal,
          embed: (texts, embedSignal) =>
            sentenceEmbedder.embed(texts, embedSignal).catch((error: unknown) => {
              throw embeddingFailure(error);
            })
        }
      : { signal };
    let chunksMade = row.chunks_made;
    let skipped = 0;
    let status: DatasetBuildStatus = laterStatus(row.status, "parsing");
    const advance = async (next: DatasetBuildStatus) => {
      if (laterStatus(status, next) === status) return;
      status = next;
      await setStatus(row.id, next);
    };
    let docs: DatasetDocument[] = [];
    let chunks: DatasetChunk[] = [];

    const flush = async () => {
      if (docs.length === 0) return;
      if (chunksMade + chunks.length > snapshot.limits.maxChunks) throw new BuildError("chunk-limit", `chunk limit ${snapshot.limits.maxChunks} exceeded`);
      const reuse = cursor.reuseFrom ? await reusableVectors(pool, cursor.reuseFrom, chunks) : new Map<string, { embedding: number[]; mrl: number[] | null }>();
      const pending = chunks.filter((chunk) => !reuse.has(reuseKey(chunk.docId, chunk.chunkIndex)));
      const fresh = new Map<DatasetChunk, number[]>();
      if (pending.length > 0) await advance("embedding");
      for (let start = 0; start < pending.length; start += embedBatch) {
        throwIfAborted(signal);
        const part = pending.slice(start, start + embedBatch);
        const vectors = await withUsage({ stage: "dataset-build" }, () => embedDocuments(model, part.map((chunk) => chunk.embedText), embedding)).catch((error: unknown) => {
          throw embeddingFailure(error);
        });
        part.forEach((chunk, index) => fresh.set(chunk, vectors[index] as number[]));
      }
      throwIfAborted(signal);
      const rows = chunks.map((chunk) => {
        const copied = reuse.get(reuseKey(chunk.docId, chunk.chunkIndex));
        const full = copied?.embedding ?? (fresh.get(chunk) as number[]);
        return { chunk, embedding: full, mrl: mrl === null ? null : (copied?.mrl ?? reduceMrl(full, mrl)) };
      });
      // 적재 중에도 배치마다 남은 디스크를 본다: 이 배치의 대략 크기(본문 + 벡터 4바이트 × 차원, 인덱스 몫으로 두 배)를 쓰고도 예비분이 남아야 한다.
      const vectorBytes = (dimensions + (mrl ?? 0)) * 4;
      await ensureFreeSpace(ctx.dataDir, 2 * rows.reduce((sum, item) => sum + Buffer.byteLength(item.chunk.body) + Buffer.byteLength(item.chunk.title) + vectorBytes, 0));
      const inserted = await insertChunks(pool, table, rows);
      // 같은 배치를 다시 넣는 재개(이미 커밋됨)는 0 행이 들어간다: 복사 수도 세지 않는다.
      const copied = inserted > 0 ? chunks.length - pending.length : 0;
      const last = docs[docs.length - 1] as DatasetDocument;
      cursor.afterDocId = last.docId;
      await pool.query(
        `update dataset_builds set documents_read = documents_read + $2, chunks_made = chunks_made + $3, vectors_stored = vectors_stored + $4,
           vectors_copied = vectors_copied + $5, documents_skipped = documents_skipped + $6, cursor = $7, usage = coalesce($8, usage) where id = $1`,
        [row.id, docs.length, chunks.length, inserted, copied, skipped, JSON.stringify(cursor), JSON.stringify(usage())]
      );
      chunksMade += chunks.length;
      skipped = 0;
      docs = [];
      chunks = [];
    };

    const stream = ports.readDocuments(
      ctx,
      { source, mapping: snapshot.mapping, revision },
      { signal, limits: snapshot.limits, ...(cursor.afterDocId !== undefined ? { afterDocId: cursor.afterDocId } : {}), onSkip: () => void (skipped += 1) }
    );
    for await (const document of stream) {
      throwIfAborted(signal);
      const chunked = await ports.chunkDocument(document, snapshot.chunking, embedding, counter, chunkContext);
      docs.push(document);
      chunks.push(...chunked.chunks);
      if (chunked.chunks.length > 0) await advance("chunking");
      if (chunks.length >= batchChunks) await flush();
    }
    await flush();
    if (skipped > 0) await pool.query("update dataset_builds set documents_skipped = documents_skipped + $2 where id = $1", [row.id, skipped]);
    throwIfAborted(signal);

    await advance("indexing");
    await createVectorIndex(pool, table, mrl === null ? "embedding" : "embedding_mrl");
    // 저장한 벡터 = 테이블에 실제로 있는 행 수.
    await pool.query("update dataset_builds set vectors_stored = $2 where id = $1", [row.id, await countRows(pool, table)]);
    await activate(row, usage());
  }

  async function runOne(row: BuildRow) {
    const controller = new AbortController();
    let resolveDone: () => void = () => undefined;
    const done = new Promise<void>((resolve) => (resolveDone = resolve));
    current = { buildId: row.id, controller, reason: null, done };
    const ledger = createLedger();
    // 이번 실행의 장부 + 앞 실행들의 사용량. 모델을 한 번도 부르지 않았으면 앞 것 그대로(없으면 null).
    const usage = (): RunUsage | null => {
      const snapshot = ledger.snapshot();
      return snapshot.entries.length === 0 ? row.usage : mergeUsage(row.usage, snapshot);
    };
    try {
      if (row.cancel_requested) throw new Stopped("cancelled");
      await withUsage({ ledger, stage: "dataset-build" }, () => execute(row, controller.signal, usage));
    } catch (error) {
      const reason = current.reason ?? (row.cancel_requested ? "cancel" : null);
      if (reason === "shutdown") {
        // 다음 시작 때 이어 간다: 상태 · cursor 를 그대로 두고, 정상 종료이므로 재개 시도 하나를 되돌린다(죽은 것만 센다).
        await pool
          .query("update dataset_builds set attempts = greatest(attempts - 1, 0), usage = coalesce($2, usage) where id = $1", [row.id, JSON.stringify(usage())])
          .catch((saveError: unknown) => console.error(`dataset build ${row.id} shutdown bookkeeping failed`, saveError));
      } else if (reason === "cancel" || (await loadRow(row.id))?.cancel_requested) {
        await finish(row.id, row.dataset_id, "cancelled", null, null, usage());
      } else {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`dataset build ${row.id} failed: ${message}`);
        await finish(row.id, row.dataset_id, "failed", message.slice(0, 2000), errorCodeOf(error), usage()).catch((finishError: unknown) =>
          console.error(`dataset build ${row.id} cleanup failed`, finishError)
        );
      }
    } finally {
      ledger.close();
      current = null;
      resolveDone();
    }
  }

  function pump() {
    if (closed) return;
    if (loop) {
      again = true;
      return;
    }
    loop = (async () => {
      for (;;) {
        again = false;
        if (closed) return;
        const { rows } = await pool.query<{ id: number }>("select id from dataset_builds where status not in ('ready', 'failed', 'cancelled') order by id limit 1");
        const next = rows[0] ? await loadRow(rows[0].id) : null;
        if (!next) {
          if (again) continue;
          return;
        }
        await runOne(next);
      }
    })()
      .catch((error: unknown) => console.error(`dataset build queue stopped: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        loop = null;
        if (again && !closed) pump();
      });
  }

  return {
    async start(datasetId, request) {
      const dataset = await getDataset(pool, datasetId);
      if (!dataset) throw new DatasetInvalid("dataset not found");
      const problem = dataset.source.kind === "table" ? null : embeddingProblem(dataset.embedding);
      if (problem) throw new DatasetInvalid(problem);
      const snapshot: DatasetBuildSnapshot = {
        source: dataset.source,
        mapping: dataset.mapping,
        chunking: dataset.chunking,
        embedding: dataset.embedding,
        limits: dataset.limits,
        tokenizer: dataset.chunking.tokenizer.kind === "builtin" ? "builtin" : `huggingface:${dataset.chunking.tokenizer.model}`
      };
      const client = await pool.connect();
      let buildId: number;
      try {
        await client.query("begin");
        // 같은 데이터셋의 열린 빌드는 하나: 동시에 들어온 요청을 줄 세운다.
        await client.query("select pg_advisory_xact_lock(hashtext('dataset-build'), $1)", [datasetId]);
        const open = await client.query<{ id: number }>("select id from dataset_builds where dataset_id = $1 and status not in ('ready', 'failed', 'cancelled') order by id limit 1", [datasetId]);
        buildId =
          open.rows[0]?.id ??
          (
            await client.query<{ id: number }>("insert into dataset_builds (dataset_id, snapshot, cursor) values ($1, $2, $3) returning id", [
              datasetId,
              JSON.stringify(snapshot),
              JSON.stringify({ resync: request.resync !== false } satisfies Cursor)
            ])
          ).rows[0]!.id;
        await client.query("commit");
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
      // 큐를 깨우기 전에 읽는다: 응답은 접수한 시점의 상태(새 빌드면 queued)다.
      const accepted = (await getBuild(pool, datasetId, buildId)) as DatasetBuild;
      pump();
      return accepted;
    },

    async cancel(datasetId, buildId) {
      const build = await getBuild(pool, datasetId, buildId);
      if (!build || finalStatuses.includes(build.status)) return null;
      await pool.query("update dataset_builds set cancel_requested = true where id = $1", [buildId]);
      const running = current;
      if (running && running.buildId === buildId) {
        running.reason = "cancel";
        running.controller.abort(new Stopped("cancelled"));
        await running.done;
      } else {
        await finish(buildId, datasetId, "cancelled", null);
      }
      return getBuild(pool, datasetId, buildId);
    },

    async resume() {
      closed = false;
      pump();
    },

    async close() {
      closed = true;
      const running = current;
      if (running) {
        running.reason = "shutdown";
        running.controller.abort(new Stopped("shutdown"));
      }
      await loop;
    }
  };
}
