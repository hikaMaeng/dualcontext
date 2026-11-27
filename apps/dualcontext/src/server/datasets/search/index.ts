// 데이터셋 검색(담당 D): 활성 빌드 테이블에서 질의 벡터 검색 + 식별자 검색. 수집(collect/pgvector 의 datasetId 경로)과 시험 검색이 같이 쓴다.
// 행 id 기준 중복 제거 + 문서당 perDoc 개, 청크 전체를 싣는다(snippetChars 로 자르지 않는다). HNSW 후보 topK × 8 에 맞춰 ef_search 를 트랜잭션에서 설정한다.
// 질의 임베딩은 활성 빌드의 설정 스냅샷(모델 · 접두 · 차원)으로 만든다: 데이터셋 설정을 고쳐도 재빌드 전까지는 적재한 모델로 묻는다.
// 기존 테이블 출처(옛 ds_* 테이블)는 doc_id · chunk_index 가 없어 행 하나를 문서 하나로 본다(doc_id = id, chunk_index = 0).
import type pg from "pg";
import { datasetSearchDefaults, type DatasetEmbedding, type DatasetMapping, type DatasetResearcherConfig, type DatasetSource, type DatasetSearchHit, type DatasetSearchResponse } from "dualcontext_domain/common";
import { raceAbort, throwIfAborted } from "../../collect/abort/index.js";
import { extractIdentifiers, likePattern } from "../../collect/pgvector/identifiers.js";
import { reduceMrl } from "../../collect/pgvector/index.js";
import { datasetModel, embedQuery, resolvedModelName } from "../embedding/index.js";
import { countRowsUpTo, isBuildTable } from "../store/index.js";
import type { DatasetContext } from "../types.js";
import { candidateCount, efSearchFor, identifierEnabled, maxLiteralHits, numberRefsEnabled, pickHits } from "./select.js";

export type DatasetSearchOptions = Pick<DatasetResearcherConfig, "topK" | "perDoc" | "minScore" | "identifierSearch">;
/** 검색은 DB 와 모델만 쓴다(허깅페이스 · 데이터 폴더는 필요 없다). 수집 경로가 전체 문맥 없이 부를 수 있게 좁힌다. */
export type SearchContext = Pick<DatasetContext, "pool" | "model">;

export class DatasetNotReady extends Error {}

/** numberRefs: 번호 참조를 할지(select 의 numberRefsEnabled, 활성 빌드 스냅샷의 출처 · 매핑으로 정한다). */
type Target = { buildId: number; table: string; embedding: DatasetEmbedding; numberRefs: boolean };

/** 활성 빌드의 테이블과 설정 스냅샷. 활성 빌드 · 테이블이 없으면 DatasetNotReady. */
async function activeTarget(pool: pg.Pool, datasetId: number): Promise<Target> {
  const { rows } = await pool.query<{ id: number; table_name: string | null; embedding: DatasetEmbedding; source: DatasetSource | null; mapping: DatasetMapping | null }>(
    `select b.id, b.table_name, b.snapshot -> 'embedding' as embedding, b.snapshot -> 'source' as source, b.snapshot -> 'mapping' as mapping
       from datasets d join dataset_builds b on b.id = d.active_build_id where d.id = $1`,
    [datasetId]
  );
  const row = rows[0];
  if (!row || row.table_name === null) throw new DatasetNotReady(`dataset ${datasetId} has no active build`);
  return { buildId: row.id, table: row.table_name, embedding: row.embedding, numberRefs: numberRefsEnabled({ source: row.source, mapping: row.mapping }) };
}

/** 실행 하나 안에서 기억하는 질의 벡터 수. 넘으면 더 기억하지 않고 매번 임베딩한다(출발값). */
export const maxQueryVectors = 256;

/**
 * 같은 실행에서 같은 모델 · 질의 접두 · 차원 · 질의를 쓰는 데이터셋 조사원끼리 질의 벡터를 나눈다(진행 중인 임베딩도 함께 기다린다).
 * 키 = JSON [실제 모델 이름(빈 값이면 AI 서버 설정 모델), 질의 접두, 차원, 질의]. 범위 · 수명 = 실행 하나(runAugment 가 만들어 Deps.queryVectors 로 넘기고,
 * 실행이 끝나면 참조와 함께 사라진다). 상한 = maxQueryVectors 개. 비우는 쪽 = 실패한 임베딩은 이 캐시가 바로 지운다(다음 조사원이 다시 시도한다).
 */
export type QueryVectorCache = { get: (key: string, make: () => Promise<number[]>) => Promise<number[]>; size: () => number };

export function createQueryVectorCache(limit: number = maxQueryVectors): QueryVectorCache {
  const vectors = new Map<string, Promise<number[]>>();
  return {
    get(key, make) {
      const found = vectors.get(key);
      if (found) return found;
      const made = make();
      if (vectors.size >= limit) return made;
      vectors.set(key, made);
      made.catch(() => vectors.delete(key));
      return made;
    },
    size: () => vectors.size
  };
}

/** 수집 경로가 store 큐 밖에서 질의 임베딩을 먼저 만들 때 쓴다(옛 경로와 같은 분업). cache 를 주면 같은 실행의 다른 데이터셋 조사원과 나눈다. */
export async function datasetQueryVector(ctx: SearchContext, datasetId: number, query: string, cache?: QueryVectorCache): Promise<number[]> {
  const { embedding } = await activeTarget(ctx.pool, datasetId);
  const make = async () => embedQuery(await datasetModel(ctx.model, embedding, { background: false }), query, embedding);
  if (!cache) return make();
  const key = JSON.stringify([await resolvedModelName(ctx.model, embedding), embedding.queryPrefix, embedding.dimensions, query]);
  return cache.get(key, make);
}

const columnsOf = (table: string) =>
  isBuildTable(table) ? `id::int as id, source_id, doc_id, chunk_index, title, body` : `id::int as id, coalesce(source_id::text, '') as source_id, id::text as doc_id, 0 as chunk_index, title::text as title, body::text as body`;

type Row = { id: number; source_id: string; doc_id: string; chunk_index: number; title: string; body: string; score?: number | null };

const toHit = (row: Row, match?: "identifier"): DatasetSearchHit => ({
  id: row.id,
  docId: row.doc_id,
  sourceId: row.source_id,
  chunkIndex: row.chunk_index,
  title: row.title,
  body: row.body,
  score: row.score === undefined || row.score === null ? null : Number(Number(row.score).toFixed(4)),
  ...(match ? { match } : {})
});

const literal = (vector: number[]) => `[${vector.join(",")}]`;

/** 벡터 후보(점수 내림차순). MRL 이 있으면 축소 컬럼(HNSW)으로 topK × 8 개를 뽑아 전체 차원으로 재순위화한다. ef_search 는 이 트랜잭션에만 건다. */
async function vectorCandidates(pool: pg.Pool, target: Target, vector: number[], topK: number): Promise<DatasetSearchHit[]> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('hnsw.ef_search', $1, true)", [String(efSearchFor(topK))]);
    const columns = columnsOf(target.table);
    const mrl = target.embedding.mrlDimensions;
    const { rows } =
      mrl !== null
        ? await client.query<Row>(
            `select id, source_id, doc_id, chunk_index, title, body, 1 - (embedding <=> $2::vector) as score from (
               select ${columns}, embedding from "${target.table}" order by embedding_mrl <=> $1::vector limit $3
             ) candidates order by embedding <=> $2::vector`,
            [literal(reduceMrl(vector, mrl)), literal(vector), candidateCount(topK)]
          )
        : await client.query<Row>(`select ${columns}, 1 - (embedding <=> $1::vector) as score from "${target.table}" order by embedding <=> $1::vector limit $2`, [literal(vector), candidateCount(topK)]);
    await client.query("commit");
    return rows.map((row) => toHit(row));
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 질의 속 식별자(CVE ID, 모델명)를 제목 · 본문에서, 번호 참조(「질문 61」)를 원본 ID 에서 문자열로 찾는다. 순차 스캔이라 큰 테이블은 기본으로 끈다.
 * 번호 참조는 numberRefs(번호 열이 실제로 있음)일 때만: 행 번호 · HF 행 id 를 질의 속 번호와 맞추지 않는다.
 */
async function identifierHits(pool: pg.Pool, table: string, query: string, numberRefs: boolean, signal?: AbortSignal): Promise<DatasetSearchHit[]> {
  const { literals, refs } = extractIdentifiers(query);
  const select = `select * from (select ${columnsOf(table)} from "${table}") t`;
  const found: DatasetSearchHit[] = [];
  for (const value of literals) {
    throwIfAborted(signal);
    const { rows } = await raceAbort(pool.query<Row>(`${select} where title ilike $1 or body ilike $1 order by id limit ${maxLiteralHits + 1}`, [likePattern(value)]), signal);
    if (rows.length <= maxLiteralHits) found.push(...rows.map((row) => toHit(row, "identifier")));
  }
  for (const ref of numberRefs ? refs : []) {
    throwIfAborted(signal);
    const { rows } = await raceAbort(pool.query<Row>(`${select} where source_id = $1 or source_id like $2 order by id limit 2`, [ref, `%/${ref}`]), signal);
    found.push(...rows.map((row) => toHit(row, "identifier")));
  }
  return found;
}

/** 활성 빌드가 없으면 오류(DatasetNotReady). precomputed 를 주면 질의 임베딩을 다시 하지 않는다(같은 모델 · 접두 공유). 차원이 다르면(그 사이 빌드가 바뀜) 다시 만든다. */
export async function searchDataset(ctx: SearchContext, datasetId: number, query: string, options: DatasetSearchOptions, signal?: AbortSignal, precomputed?: number[]): Promise<DatasetSearchResponse> {
  const started = Date.now();
  const target = await raceAbort(activeTarget(ctx.pool, datasetId), signal);
  const topK = options.topK;
  if (!Number.isInteger(topK) || topK < 1 || topK > 50) throw new Error("topK must be an integer from 1 to 50");
  const perDoc = options.perDoc ?? datasetSearchDefaults.perDoc;
  const minScore = options.minScore ?? datasetSearchDefaults.minScore;
  const usable = precomputed !== undefined && (target.embedding.dimensions === null || precomputed.length === target.embedding.dimensions);
  const vector = usable ? precomputed : await raceAbort(embedQuery(await datasetModel(ctx.model, target.embedding, { background: false }), query, target.embedding), signal);
  const vectorHits = await raceAbort(vectorCandidates(ctx.pool, target, vector, topK), signal);
  const identifiers =
    options.identifierSearch === false
      ? false
      : identifierEnabled(options.identifierSearch, options.identifierSearch === true ? 0 : await raceAbort(countRowsUpTo(ctx.pool, target.table, datasetSearchDefaults.identifierRowThreshold), signal));
  const exact = identifiers ? await identifierHits(ctx.pool, target.table, query, target.numberRefs, signal) : [];
  return {
    hits: pickHits(exact, vectorHits, { topK, perDoc, minScore }),
    model: await resolvedModelName(ctx.model, target.embedding),
    dimensions: vector.length,
    mrlDimensions: target.embedding.mrlDimensions,
    buildId: target.buildId,
    ms: Date.now() - started
  };
}

/** 라우팅 작성 지원(데이터 프로필)용 표본 청크: 활성 빌드에서 id 순서로 고르게 n 개. */
export async function sampleChunks(ctx: Pick<DatasetContext, "pool">, datasetId: number, n: number): Promise<{ id: number; docId: string; title: string; body: string }[]> {
  const target = await activeTarget(ctx.pool, datasetId);
  const size = Math.max(1, Math.min(Math.floor(n), 1000));
  const { rows } = await ctx.pool.query<Row>(
    `select id, source_id, doc_id, chunk_index, title, body from (
       select ${columnsOf(target.table)}, row_number() over (order by id) as position, count(*) over () as total from "${target.table}"
     ) t where (position - 1) % greatest(1, total / $1) = 0 order by id limit $1`,
    [size]
  );
  return rows.map((row) => ({ id: row.id, docId: row.doc_id, title: row.title, body: row.body }));
}
