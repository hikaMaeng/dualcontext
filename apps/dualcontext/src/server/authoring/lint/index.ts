// 정적 검사(담당 E): 저장 때 경고, 차단 없음. 빈 설명 · 짧은 설명(lintShortDescriptionChars) · 만능 표현 · 키워드에만 있는 용어 ·
// 이웃과 과도한 유사(같은 그룹 라우팅 임베딩, 메모리 계산) · 그룹 라우터가 요구하는 이름 누락. 글 규칙은 rules.ts.
import type { LintResult, ResearcherDraft } from "dualcontext_domain/common";
import { cosine } from "dualcontext_domain/server";
import type { Deps } from "../../augment/index.js";
import { listResearchers } from "../../admin/researchers/index.js";
import { readRouting } from "../../routing/groups/index.js";
import { researcherText } from "../../routing/text/index.js";
import { createDraftVectors, draftToResearcher } from "../draft/index.js";
import { neighborSimilarityLimit, textWarnings } from "./rules.js";

/**
 * 이웃 유사도는 같은 그룹(개별 라우터가 없는 활성 조사원)의 라우팅 글 벡터로 잰다(DB 캐시는 읽기만). 임베딩 서버를 쓸 수 없으면
 * 그 항목만 건너뛴다(경고는 차단이 아니므로 나머지 규칙은 그대로 돌려준다).
 */
export async function lintDraft(deps: Deps, draft: ResearcherDraft): Promise<LintResult> {
  const [saved, routing] = await Promise.all([listResearchers(deps.pool), readRouting(deps.pool)]);
  const group = routing.groups.find((entry) => entry.id === draft.groupId) ?? routing.groups[0];
  const stage = draft.router ?? routing.routers.find((entry) => entry.id === group?.routerId)?.stage;
  const prompts = (stage?.steps ?? []).flatMap((step) => (step.type === "llm" ? [step.prompt] : []));
  const warnings = textWarnings(draft, prompts);
  const neighbors = saved.filter((researcher) => researcher.enabled && !researcher.router && researcher.groupId === draft.groupId && researcher.id !== draft.id);
  if (neighbors.length > 0 && draft.description.trim() !== "") {
    try {
      const vectors = await createDraftVectors(deps)([draftToResearcher(draft, undefined), ...neighbors], researcherText);
      const best = neighbors
        .map((researcher, index) => ({ researcher, similarity: cosine(vectors[0], vectors[index + 1]) }))
        .sort((a, b) => b.similarity - a.similarity)[0];
      if (best && best.similarity >= neighborSimilarityLimit) {
        warnings.push({ code: "neighbor-too-similar", neighbor: { id: best.researcher.id, name: best.researcher.name, similarity: Number(best.similarity.toFixed(4)) }, threshold: neighborSimilarityLimit });
      }
    } catch {
      // 임베딩을 못 하면 이웃 유사 검사만 건너뛴다.
    }
  }
  return { warnings };
}
