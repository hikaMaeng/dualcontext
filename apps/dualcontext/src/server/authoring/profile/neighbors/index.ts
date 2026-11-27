// 이웃 대조: 초안과 같은 그룹의 켜진 조사원 중 라우팅 임베딩(이름 + 설명 + 키워드, routing 과 같은 글)이 가까운 순.
// 임베딩은 authoring/draft 의 createDraftVectors(담당 E)로 계산한다: 저장된 조사원은 캐시를 읽고, 초안은 메모리에서만 계산한다(DB 에 쓰지 않는다).
import type { NeighborComparison, Researcher, ResearcherDraft } from "dualcontext_domain/common";
import { listResearchers } from "../../../admin/researchers/index.js";
import type { Deps } from "../../../augment/index.js";
import { withUsage } from "../../../tokens/scope/index.js";
import { createDraftVectors, draftResearcherId, withDraft } from "../../draft/index.js";
import { compareTerms } from "./compare.js";

/** routing/index.ts 의 조사원 임베딩 글과 같은 규칙. */
export const routingText = (researcher: Researcher) => `${researcher.name}\n${researcher.description}\n${researcher.keywords.join(", ")}`;

/** 바꿔 끼울 수 있는 부품(시험용). 기본은 DB 의 조사원 목록과 E 의 초안 처리 · 메모리 임베딩. */
export type NeighborPorts = {
  researchers?: () => Promise<Researcher[]>;
  withDraft?: (researchers: Researcher[], draft: ResearcherDraft) => Researcher[];
  vectors?: (researchers: Researcher[], textOf: (researcher: Researcher) => string) => Promise<number[][]>;
};

export async function compareNeighbors(deps: Deps, draft: ResearcherDraft, limit: number, ports: NeighborPorts = {}): Promise<NeighborComparison> {
  const all = (ports.withDraft ?? withDraft)(await (ports.researchers ?? (() => listResearchers(deps.pool)))(), draft);
  const draftId = draft.id ?? draftResearcherId;
  const self = all.find((researcher) => researcher.id === draftId);
  if (!self) throw new Error("draft is missing from the candidate list");
  const others = all.filter((researcher) => researcher.id !== draftId && researcher.enabled && researcher.groupId === draft.groupId);
  if (others.length === 0) return { neighbors: [], unique: compareTerms(self, [], [], limit).unique };
  const vectorsOf = ports.vectors ?? createDraftVectors(deps);
  const vectors = await withUsage({ stage: "authoring" }, () => vectorsOf([self, ...others], routingText));
  return compareTerms(self, vectors[0] ?? [], others.map((researcher, index) => ({ researcher, vector: vectors[index + 1] ?? [] })), limit);
}
