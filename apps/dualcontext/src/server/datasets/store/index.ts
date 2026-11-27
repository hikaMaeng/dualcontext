// 빌드 테이블(담당 D): `ds_u<데이터셋>_b<빌드>` 를 서버가 만들고 컬럼 이름은 고정한다. 이름은 서버 id 로만 만든다.
// 컬럼: id, source_id, doc_id, chunk_index, title, body, token_count, content_hash, embedding vector(N), embedding_mrl vector(M)?
// HNSW 는 적재가 끝난 뒤 만든다(MRL 이 있으면 embedding_mrl, 없으면 embedding. 둘 다 2,000 차원 이하).
import type pg from "pg";
import type { DatasetChunk } from "../types.js";

export function buildTableName(datasetId: number, buildId: number): string {
  throw new Error("not implemented: datasets/store");
}

export async function createBuildTable(pool: pg.Pool, table: string, dimensions: number, mrlDimensions: number | null): Promise<void> {
  throw new Error("not implemented: datasets/store");
}

/** 한 배치를 한 트랜잭션으로 넣는다. (doc_id, chunk_index) 가 이미 있으면 건너뛴다(재개). 넣은 행 수를 돌려준다. */
export async function insertChunks(pool: pg.Pool, table: string, rows: { chunk: DatasetChunk; embedding: number[]; mrl: number[] | null }[]): Promise<number> {
  throw new Error("not implemented: datasets/store");
}

/** 다시 동기화: 이전 빌드 테이블에서 content_hash 가 같은 청크의 벡터를 찾는다. 키 = `${docId}\u0000${chunkIndex}`. */
export async function reusableVectors(pool: pg.Pool, previousTable: string, chunks: DatasetChunk[]): Promise<Map<string, { embedding: number[]; mrl: number[] | null }>> {
  throw new Error("not implemented: datasets/store");
}

/** 재개 지점: 테이블에 들어간 마지막 문서(빌드 순서 기준)는 호출자가 cursor 로 기록한다. 여기서는 행 수만. */
export async function countRows(pool: pg.Pool, table: string): Promise<number> {
  throw new Error("not implemented: datasets/store");
}

export async function createVectorIndex(pool: pg.Pool, table: string, column: "embedding" | "embedding_mrl"): Promise<void> {
  throw new Error("not implemented: datasets/store");
}

export async function dropBuildTable(pool: pg.Pool, table: string): Promise<void> {
  throw new Error("not implemented: datasets/store");
}
