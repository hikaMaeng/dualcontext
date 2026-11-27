// 초안 제안(mode=draft): 프로필(요청에 없으면 만든다) · 그룹 라우터 프롬프트 · 이웃 · 열린 분석 기록(조사원 · 그룹 · 라우터 대상)을 읽혀 설명 · 키워드 초안을 받는다.
// 저장하지 않는다(작성자가 받아들여야 반영된다).
import type { DataProfile, DraftSuggestion, NeighborComparison, ResearcherDraft, RoutingFinding } from "dualcontext_domain/common";
import type { Deps } from "../../../augment/index.js";
import type { DatasetContext } from "../../../datasets/types.js";
import { readRouting, type Routing } from "../../../routing/groups/index.js";
import { withUsage } from "../../../tokens/scope/index.js";
import { listFindings } from "../../findings/index.js";
import { compareNeighbors, defaultSampleSize, profileDraft, type NeighborPorts, type ProfilePorts } from "../../profile/index.js";
import { draftPrompt, parseDrafts } from "./prompt.js";

/** 프롬프트에 싣는 열린 분석 기록 수 상한. */
const maxFindings = 20;
const neighborLimit = 3;

export type DraftPorts = ProfilePorts & {
  routing?: () => Promise<Routing>;
  findings?: (draft: ResearcherDraft, routerId: number | null) => Promise<RoutingFinding[]>;
  neighbors?: NeighborPorts;
};

/** 조사원(저장된 경우) · 그룹 · 라우터를 대상으로 한 열린 기록. 같은 기록은 한 번만. */
async function openFindings(deps: Deps, draft: ResearcherDraft, routerId: number | null): Promise<RoutingFinding[]> {
  const targets = [
    ...(draft.id !== null ? [{ targetKind: "researcher" as const, targetId: draft.id }] : []),
    { targetKind: "group" as const, targetId: draft.groupId },
    ...(routerId !== null ? [{ targetKind: "router" as const, targetId: routerId }] : [])
  ];
  const lists = await Promise.all(targets.map((target) => listFindings(deps.pool, { ...target, status: "open" })));
  const seen = new Set<number>();
  return lists.flat().filter((finding) => !seen.has(finding.id) && seen.add(finding.id));
}

export async function suggestDrafts(deps: Deps, datasets: DatasetContext, draft: ResearcherDraft, given: DataProfile | undefined, ports: DraftPorts = {}): Promise<DraftSuggestion[]> {
  const routing = await (ports.routing ?? (() => readRouting(deps.pool)))();
  const group = routing.groups.find((entry) => entry.id === draft.groupId) ?? routing.groups[0];
  const router = group ? (routing.routers.find((entry) => entry.id === group.routerId) ?? null) : null;
  const [profile, neighbors, findings] = await Promise.all([
    given ?? profileDraft(deps, datasets, draft, defaultSampleSize, ports),
    compareNeighbors(deps, draft, neighborLimit, ports.neighbors).catch((error: unknown): NeighborComparison => {
      // 이웃이 없거나 임베딩을 못 해도 초안은 만들 수 있다. 실패를 숨기지 않도록 로그를 남긴다.
      console.error(`authoring suggest: neighbors skipped (${error instanceof Error ? error.message : String(error)})`);
      return { neighbors: [], unique: [] };
    }),
    (ports.findings ?? ((target, routerId) => openFindings(deps, target, routerId)))(draft, router?.id ?? null)
  ]);
  const { prompt, table, scoped } = draftPrompt({ draft, profile, router: router ? { name: router.name, stage: router.stage } : null, neighbors, findings: findings.slice(0, maxFindings) });
  const answer = await withUsage({ stage: "authoring", researcher: draft.name }, () => deps.model.chat(prompt));
  return parseDrafts(answer, table, profile.samples.length > 0, scoped);
}
