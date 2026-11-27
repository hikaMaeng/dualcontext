// 데이터 프로필 · 이웃 대조(담당 F). 표본: 벡터 데이터 = 데이터셋 청크(datasets/search 의 sampleChunks, 담당 D) · 크롤 = 제목과 장 ·
// 폴더 = 파일 제목 · 코드베이스 = 심볼과 README. 웹 검색처럼 데이터가 없으면 skipped. 모델 호출은 withUsage({ stage: "authoring" }).
import type { DataProfile, NeighborComparison, ResearcherDraft } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import type { DatasetContext } from "../../datasets/types.js";

export async function profileDraft(deps: Deps, datasets: DatasetContext, draft: ResearcherDraft, sampleSize: number): Promise<DataProfile> {
  throw new Error("not implemented: authoring/profile/profileDraft");
}

/** 같은 그룹에서 라우팅 임베딩이 가까운 조사원(초안 임베딩은 authoring/draft 의 createDraftVectors 로 메모리 계산). */
export async function compareNeighbors(deps: Deps, draft: ResearcherDraft, limit: number): Promise<NeighborComparison> {
  throw new Error("not implemented: authoring/profile/compareNeighbors");
}
