// 라우팅 미리보기의 후보 풀이(순수): 갈래마다 후보 점수 · 순위 · 통과 · 탈락 이유. 이유 판정은 점검(authoring/check)과 같은 함수다.
import type { Researcher, RouterPreviewCandidate, StepTrace } from "dualcontext_domain/common";
import type { Selection } from "dualcontext_domain/server";
import { embeddingStage, embeddingVerdicts, scoringRule } from "../../authoring/check/evaluate/verdict.js";
import type { Lane } from "../../routing/index.js";

/**
 * selection 은 질의 하나(또는 하위 질문)의 조사원 선택 결과다. 갈래의 점수는 selection.scores 중 그 갈래 후보의 것,
 * 규칙은 그 갈래 단계 기록(groups · individual 의 steps)과 맞춘 첫 임베딩 단계다.
 * reason: 임베딩에서 떨어졌으면 그 이유(below-min-score · margin · top-k), 임베딩은 통과했지만 최종 선택에 없으면 "later-step".
 */
export function laneCandidates(lane: Lane, selection: Selection<Researcher>, draftId: number | null): RouterPreviewCandidate[] {
  const traces: StepTrace[] =
    lane.kind === "group" ? (selection.groups?.find((entry) => entry.groupId === lane.groupId)?.steps ?? []) : (selection.individual?.find((entry) => entry.researcher === lane.name)?.steps ?? []);
  const ids = new Set(lane.candidates.map((researcher) => researcher.id));
  const rule = scoringRule(embeddingStage(lane.stage), traces) ?? scoringRule(lane.stage, traces);
  const verdicts = rule ? embeddingVerdicts((selection.scores ?? []).filter((entry) => ids.has(entry.id)), rule) : new Map();
  const selected = new Set(selection.selected.map((researcher) => researcher.id));
  return lane.candidates
    .map((researcher) => {
      const verdict = verdicts.get(researcher.id);
      const passed = selected.has(researcher.id);
      return {
        name: researcher.name,
        draft: draftId !== null && researcher.id === draftId,
        score: verdict ? Number(verdict.score.toFixed(4)) : null,
        rank: verdict?.rank ?? null,
        passed,
        reason: passed ? null : (verdict?.reason ?? (verdict ? "later-step" : null))
      };
    })
    .sort((a, b) => (a.rank ?? Number.POSITIVE_INFINITY) - (b.rank ?? Number.POSITIVE_INFINITY));
}
