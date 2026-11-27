import type { Material } from "dualcontext_domain/common";
import { searchDataset, type SearchContext } from "../../datasets/search/index.js";

/**
 * pgvector 조사원(데이터셋형, config.datasetId): 데이터셋의 활성 빌드에서 찾는다. 검색 규칙은 datasets/search 가 갖는다
 * (행 id 중복 제거 + 문서당 perDoc, 청크 전체, minScore 기본 0, 식별자 검색은 행 수 임계 이하에서만, ef_search 조정).
 * 옛 테이블 조사원(config.table)은 이 경로를 지나지 않는다(collectPgvector 그대로).
 */
export async function collectDataset(ctx: SearchContext, config: Record<string, unknown>, query: string, signal?: AbortSignal, precomputed?: number[]): Promise<Material[]> {
  const datasetId = Number(config.datasetId);
  if (!Number.isInteger(datasetId) || datasetId < 1) throw new Error("datasetId must be a positive integer");
  const { hits } = await searchDataset(
    ctx,
    datasetId,
    query,
    {
      topK: Number(config.topK ?? 3),
      ...(typeof config.perDoc === "number" ? { perDoc: config.perDoc } : {}),
      ...(typeof config.minScore === "number" ? { minScore: config.minScore } : {}),
      ...(typeof config.identifierSearch === "boolean" ? { identifierSearch: config.identifierSearch } : {})
    },
    signal,
    precomputed
  );
  return hits.map((hit) => ({ title: hit.title, text: hit.body, ...(hit.score !== null ? { score: hit.score } : {}), ...(hit.match ? { match: hit.match } : {}) }));
}
