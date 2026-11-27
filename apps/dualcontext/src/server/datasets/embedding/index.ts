// 데이터셋 임베딩(담당 D): AI 서버 설정의 임베딩 서버 + 데이터셋의 모델(model.pinned). 문서 · 질의 접두 문구를 붙이고 MRL 은 collect/pgvector 의 reduceMrl.
// 모델 호출은 server/model 을 지나고 withUsage 로 단계 꼬리표를 단다(빌드: stage "dataset-build", 시험 검색 · 수집: 호출자 문맥).
import type { DatasetEmbedding } from "dualcontext_domain/common";
import type { ModelClient } from "../../model/index.js";

/** 데이터셋 모델로 고정한 클라이언트. background 면 실행 질의보다 뒤로 당긴다(빌드). 모델이 비어 있으면 AI 서버 설정 모델(옛 조사원 호환). */
export async function datasetModel(model: ModelClient, embedding: Pick<DatasetEmbedding, "model">, options: { background: boolean }): Promise<ModelClient> {
  throw new Error("not implemented: datasets/embedding/datasetModel");
}

/** 문서 글들(documentPrefix 를 붙여) → 원본 차원 벡터. 차원이 embedding.dimensions 와 다르면 오류. */
export async function embedDocuments(model: ModelClient, texts: string[], embedding: DatasetEmbedding): Promise<number[][]> {
  throw new Error("not implemented: datasets/embedding/embedDocuments");
}

/** 질의(queryPrefix 를 붙여) → 원본 차원 벡터. 같은 모델 · 접두면 한 실행 안에서 공유할 수 있게 호출자가 캐시한다. */
export async function embedQuery(model: ModelClient, query: string, embedding: DatasetEmbedding): Promise<number[]> {
  throw new Error("not implemented: datasets/embedding/embedQuery");
}

/** `POST /datasets/probe`: 시험 임베딩으로 원본 차원을 잰다. */
export async function probeDimensions(model: ModelClient, modelName: string, documentPrefix: string): Promise<{ dimensions: number; ms: number }> {
  throw new Error("not implemented: datasets/embedding/probeDimensions");
}
