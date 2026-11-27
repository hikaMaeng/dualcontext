// 데이터셋 임베딩(담당 D): AI 서버 설정의 임베딩 서버 + 데이터셋의 모델(model.pinned). 문서 · 질의 접두 문구를 붙이고 MRL 은 collect/pgvector 의 reduceMrl.
// 모델 호출은 server/model 을 지나고 withUsage 로 단계 꼬리표를 단다(빌드: stage "dataset-build", 시험 검색 · 수집: 호출자 문맥).
import type { DatasetEmbedding } from "dualcontext_domain/common";
import type { ModelClient } from "../../model/index.js";

/** 데이터셋 모델로 고정한 클라이언트. background 면 실행 질의보다 뒤로 당긴다(빌드). 모델이 비어 있으면 AI 서버 설정 모델(옛 조사원 호환). */
export async function datasetModel(model: ModelClient, embedding: Pick<DatasetEmbedding, "model">, options: { background: boolean }): Promise<ModelClient> {
  const base = options.background ? model.background() : model;
  if (embedding.model.trim() === "") return base;
  const settings = await model.settings();
  return base.pinned({ ...settings, embedding: { ...settings.embedding, model: embedding.model } });
}

/** 실제로 쓰는 임베딩 모델 이름(빈 값이면 AI 서버 설정 모델). 응답 · 보고에 쓴다. */
export async function resolvedModelName(model: ModelClient, embedding: Pick<DatasetEmbedding, "model">): Promise<string> {
  return embedding.model.trim() !== "" ? embedding.model : (await model.settings()).embedding.model;
}

/** 임베딩 서버가 데이터셋과 다른 차원을 돌려줬다(모델이 바뀜 등). 빌드는 embedding-dimensions 로 실패한다. */
export class EmbeddingDimensionsMismatch extends Error {}

const checkDimensions = (vectors: number[][], expected: number | null) => {
  for (const vector of vectors) {
    if (expected !== null && vector.length !== expected) throw new EmbeddingDimensionsMismatch(`embedding dimensions ${vector.length} differ from the dataset's ${expected}`);
  }
  return vectors;
};

/** 문서 글들(documentPrefix 를 붙여) → 원본 차원 벡터. 차원이 embedding.dimensions 와 다르면 오류. model 은 datasetModel 로 고정한 것. */
export async function embedDocuments(model: ModelClient, texts: string[], embedding: DatasetEmbedding): Promise<number[][]> {
  if (texts.length === 0) return [];
  const vectors = await model.embed(texts.map((text) => `${embedding.documentPrefix}${text}`));
  if (vectors.length !== texts.length) throw new Error(`embedding server returned ${vectors.length} vectors for ${texts.length} inputs`);
  return checkDimensions(vectors, embedding.dimensions);
}

/** 질의(queryPrefix 를 붙여) → 원본 차원 벡터. 같은 모델 · 접두면 한 실행 안에서 공유할 수 있게 호출자가 캐시한다. */
export async function embedQuery(model: ModelClient, query: string, embedding: DatasetEmbedding): Promise<number[]> {
  const [vector] = checkDimensions(await model.embed([`${embedding.queryPrefix}${query}`]), embedding.dimensions);
  if (!vector) throw new Error("embedding server returned no vector");
  return vector;
}

/** `POST /datasets/probe`: 시험 임베딩으로 원본 차원을 잰다. */
export async function probeDimensions(model: ModelClient, modelName: string, documentPrefix: string): Promise<{ dimensions: number; ms: number }> {
  const started = Date.now();
  const client = await datasetModel(model, { model: modelName }, { background: false });
  const [vector] = await client.embed([`${documentPrefix}dimension probe`]);
  if (!vector || vector.length === 0) throw new Error("embedding server returned no vector");
  return { dimensions: vector.length, ms: Date.now() - started };
}
