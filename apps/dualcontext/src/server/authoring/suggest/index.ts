// 제안(담당 F). draft: 프로필 · 그룹 라우터 프롬프트 · 열린 분석 기록(인용으로만)으로 설명 · 키워드 초안. improve: 점검 결과의 조정용 질의만 보고
// 진단(점수 미달 · 마진/topK · LLM 거절 · 오선택 · 자료 0)별 제안. 모든 제안은 근거를 갖고, 라우터 설정 변경은 note 로 제안만 한다.
import type { SuggestRequest, SuggestResponse } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import type { CheckRunner } from "../check/index.js";

export async function suggest(deps: Deps, checks: CheckRunner, request: SuggestRequest): Promise<SuggestResponse> {
  throw new Error("not implemented: authoring/suggest");
}
