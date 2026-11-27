// 점검 질의 생성(담당 F): 양성 = 표본 청크가 답하는 질문(청크 id 를 근거로, 청크 문장을 베끼지 않게 구어 · 우회 표현), 이웃 = 가까운 조사원이 맡아야 할 질문.
// 저장하지 않는다(작성자가 고른 뒤 POST /routing-queries). verifyShare 만큼 확인용으로 뗀다.
import type { GenerateQueriesRequest, GenerateQueriesResponse } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import type { DatasetContext } from "../../datasets/types.js";

export async function generateQueries(deps: Deps, datasets: DatasetContext, request: GenerateQueriesRequest): Promise<GenerateQueriesResponse> {
  throw new Error("not implemented: authoring/generate");
}
