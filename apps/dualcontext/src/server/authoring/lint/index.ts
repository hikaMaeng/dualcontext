// 정적 검사(담당 E): 저장 때 경고, 차단 없음. 빈 설명 · 짧은 설명(lintShortDescriptionChars) · 만능 표현 · 키워드에만 있는 용어 ·
// 이웃과 과도한 유사(같은 그룹 라우팅 임베딩, 메모리 계산) · 그룹 라우터가 요구하는 이름 누락.
import type { LintResult, ResearcherDraft } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";

export async function lintDraft(deps: Deps, draft: ResearcherDraft): Promise<LintResult> {
  throw new Error("not implemented: authoring/lint");
}
