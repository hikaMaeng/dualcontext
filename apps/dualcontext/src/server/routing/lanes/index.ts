import type { Researcher, StageConfig } from "dualcontext_domain/common";
import type { Routing } from "../groups/index.js";

/**
 * 조사원 선택의 갈래 하나: 그룹(자기 라우터로 소속 조사원 중에서 고른다) 또는 개별 라우터를 가진 조사원 하나.
 * name 은 장부 · 기록에 붙는 갈래 이름(그룹 이름 또는 조사원 이름), router 는 화면에 보이는 라우터 이름.
 */
export type Lane = { kind: "group" | "individual"; groupId: number; name: string; router: string; stage: StageConfig; candidates: Researcher[] };

/**
 * 활성 조사원을 갈래로 나눈다. 그룹 순서는 routing.groups(첫 그룹이 기본 그룹), 개별 갈래는 조사원 순서.
 * 개별 라우터가 있는 조사원은 그룹 후보에서 빠진다. 알 수 없는 그룹의 조사원은 기본 그룹이 맡는다(외래 키가 있어 보통 생기지 않는다).
 */
export function researcherLanes(routing: Routing, researchers: Researcher[]): { groups: Lane[]; individual: Lane[] } {
  if (routing.groups.length === 0) throw new Error("no researcher groups: the default group is missing");
  const enabled = researchers.filter((researcher) => researcher.enabled);
  const known = new Set(routing.groups.map((group) => group.id));
  const groups = routing.groups.map((group, index): Lane => {
    const router = routing.routers.find((entry) => entry.id === group.routerId);
    if (!router) throw new Error(`researcher group ${group.name} has no router (id ${group.routerId})`);
    const candidates = enabled.filter((researcher) => !researcher.router && (researcher.groupId === group.id || (index === 0 && !known.has(researcher.groupId))));
    return { kind: "group", groupId: group.id, name: group.name, router: router.name, stage: router.stage, candidates };
  });
  const individual = enabled
    .filter((researcher) => researcher.router)
    .map((researcher): Lane => ({ kind: "individual", groupId: researcher.groupId, name: researcher.name, router: researcher.name, stage: researcher.router as StageConfig, candidates: [researcher] }));
  return { groups, individual };
}
