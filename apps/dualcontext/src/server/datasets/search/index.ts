// 데이터셋 검색(담당 D): 활성 빌드 테이블에서 질의 벡터 검색 + 식별자 검색. 수집(collect/pgvector 의 datasetId 경로)과 시험 검색이 같이 쓴다.
// 행 id 기준 중복 제거 + 문서당 perDoc 개, 청크 전체를 싣는다(snippetChars 로 자르지 않는다). HNSW 후보 topK × 8 에 맞춰 ef_search 를 트랜잭션에서 설정한다.
import type { DatasetResearcherConfig, DatasetSearchResponse } from "dualcontext_domain/common";
import type { DatasetContext } from "../types.js";

export type DatasetSearchOptions = Pick<DatasetResearcherConfig, "topK" | "perDoc" | "minScore" | "identifierSearch">;

/** 활성 빌드가 없으면 오류(DatasetNotReady). precomputed 를 주면 질의 임베딩을 다시 하지 않는다(같은 모델 · 접두 공유). */
export async function searchDataset(ctx: DatasetContext, datasetId: number, query: string, options: DatasetSearchOptions, signal?: AbortSignal, precomputed?: number[]): Promise<DatasetSearchResponse> {
  throw new Error("not implemented: datasets/search");
}

/** 라우팅 작성 지원(데이터 프로필)용 표본 청크: 활성 빌드에서 고르게 n 개. */
export async function sampleChunks(ctx: DatasetContext, datasetId: number, n: number): Promise<{ id: number; docId: string; title: string; body: string }[]> {
  throw new Error("not implemented: datasets/search/sampleChunks");
}

export class DatasetNotReady extends Error {}
