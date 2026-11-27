// 데이터셋 문서 청킹(담당 A): DatasetDocument + 데이터셋 청킹 설정 → DatasetChunk[]. 순수 로직은 packages/chunking 이 갖고 여기서는 설정을 옮긴다.
// 문서 접두 문구의 토큰은 reservedTokens 로, 임베딩 입력 한도(inputLimit)는 maxTokens 상한으로 반영한다. 표 형태 행은 행 경계를 넘어 합치지 않는다.
import type { TokenCounter } from "chunking";
import type { DatasetChunking, DatasetEmbedding, DatasetTokenStats } from "dualcontext_domain/common";
import type { DatasetChunk, DatasetDocument } from "../types.js";

export type ChunkedDocument = { chunks: DatasetChunk[]; /** none 방식에서 한도를 넘은 청크 수. */ oversized: number };

/** 같은 문서 · 설정 · 카운터면 같은 결과(빌드 재개 기준). markdown 방식은 document.markdown 이 아니면 recursive 로 처리한다. */
export function chunkDocument(document: DatasetDocument, chunking: DatasetChunking, embedding: Pick<DatasetEmbedding, "documentPrefix" | "inputLimit">, counter: TokenCounter): ChunkedDocument {
  throw new Error("not implemented: datasets/chunk/chunkDocument");
}

/** 토큰 분포(미리보기 · 빌드 보고). 빈 배열이면 null. */
export function tokenStats(counts: number[]): DatasetTokenStats | null {
  throw new Error("not implemented: datasets/chunk/tokenStats");
}
