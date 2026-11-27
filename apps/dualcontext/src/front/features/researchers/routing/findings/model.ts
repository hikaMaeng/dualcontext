// 분석 기록의 순수 로직: 정렬(열림 먼저, 최근 먼저), 작성자가 올리는 기록 입력.
import type { FindingStatus, ResearcherDraft, RoutingFinding, RoutingFindingInput } from "dualcontext_domain/common";

const statusOrder: Record<FindingStatus, number> = { open: 0, applied: 1, disproved: 2 };

export function sortFindings(items: RoutingFinding[]): RoutingFinding[] {
  return [...items].sort((a, b) => statusOrder[a.status] - statusOrder[b.status] || (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

/** 작성 화면에서 올리는 기록. 작성 시점의 설정(설명 · 키워드 · 라우팅 프로필 · 그룹)을 함께 남긴다. */
export function findingInput(draft: ResearcherDraft, observation: string, author: string): RoutingFindingInput {
  return {
    target: { kind: "researcher", id: draft.id as number },
    observation: observation.trim(),
    evidence: { runIds: [], queries: [], reports: [] },
    settings: { name: draft.name, description: draft.description, keywords: draft.keywords, groupId: draft.groupId, routing: draft.routing ?? null },
    author,
    status: "open"
  };
}

export function countOpen(items: RoutingFinding[]): number {
  return items.filter((item) => item.status === "open").length;
}
