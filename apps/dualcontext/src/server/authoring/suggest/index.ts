// 제안(담당 F). draft: 프로필 · 그룹 라우터 프롬프트 · 이웃 · 열린 분석 기록(인용으로만)으로 설명 · 키워드 초안(suggest/draft).
// improve: 점검 결과의 조정용 질의만 보고 진단(점수 미달 · 마진/topK · LLM 거절 · 오선택 · 자료 0)별 제안(suggest/improve).
// 모든 제안은 근거를 갖고(없으면 버린다), 라우터 설정 변경은 note 로 제안만 한다. 아무것도 저장하지 않는다.
import type { SuggestRequest, SuggestResponse } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import type { DatasetContext } from "../../datasets/types.js";
import type { CheckRunner } from "../check/index.js";
import { suggestDrafts, type DraftPorts } from "./draft/index.js";
import { suggestImprovements } from "./improve/index.js";

export { CheckNotFound, CheckNotReady } from "./improve/index.js";
export type { DraftPorts } from "./draft/index.js";

/** checkId 없이 improve 를 부르면 던진다(400). */
export class SuggestRequestInvalid extends Error {}

/** datasets 는 프로필 · 표본을 읽을 때 쓴다(draft: 프로필 생성, improve: 데이터 표본. 프로필 출처가 데이터셋 표본을 읽는다). */
export async function suggest(deps: Deps, checks: CheckRunner, request: SuggestRequest, datasets: DatasetContext, ports: DraftPorts = {}): Promise<SuggestResponse> {
  if (request.mode === "improve") {
    if (request.checkId === undefined) throw new SuggestRequestInvalid("improve needs checkId");
    return { drafts: [], improvements: await suggestImprovements(deps, checks, request.checkId, request.draft, request.profile, datasets, ports) };
  }
  return { drafts: await suggestDrafts(deps, datasets, request.draft, request.profile, ports), improvements: [] };
}
