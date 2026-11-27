// 기준(저장된 상태) 판정을 따로 돌릴지 정하는 순수 규칙. 초안 갈래와 기준 갈래가 라우팅상 같으면 기준 판정은 초안 판정을 그대로 쓴다:
// 같은 입력을 LLM 에 다시 물으면 출력의 비결정성 때문에 바뀐 것이 없는데도 「빼앗기」가 잡힌다(인수 검증 관찰 5).
import type { Researcher, StageConfig } from "dualcontext_domain/common";

type LaneLike = { stage: StageConfig; candidates: Researcher[] };

/** 키를 정렬한 JSON(DB 의 jsonb 와 요청 본문이 키 순서만 다른 경우를 같게 본다). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, entry]) => entry !== undefined);
    return `{${entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** 후보 하나에서 라우팅 판정이 읽는 항목(라우팅 글 · R4 프로필 · 개별 라우터 · 소속 · 활성). 수집 설정(type · config)은 후보 포함 여부로만 영향을 준다. */
const routingKey = (researcher: Researcher) =>
  canonicalJson([researcher.id, researcher.name, researcher.description, researcher.keywords, researcher.enabled, researcher.groupId, researcher.router ?? null, researcher.routing ?? null]);

/**
 * 두 갈래가 라우팅상 같은가: 같은 단계(프롬프트 포함)와 같은 순서의 같은 후보(라우팅 항목이 모두 같음).
 * 같으면 같은 질의에 대해 실제 라우팅이 받는 입력(후보 목록 · 프롬프트 · 임베딩 글)이 같다.
 */
export function sameRouting(lane: LaneLike, baseLane: LaneLike): boolean {
  if (canonicalJson(lane.stage) !== canonicalJson(baseLane.stage)) return false;
  if (lane.candidates.length !== baseLane.candidates.length) return false;
  return lane.candidates.every((researcher, index) => routingKey(researcher) === routingKey(baseLane.candidates[index] as Researcher));
}

/** 반복 판정의 과반 선택: runs 번 중 과반(> runs / 2)에 든 id. 순서는 처음 나온 순서. */
export function majorityIds(selections: Iterable<number>[], runs: number): number[] {
  const counts = new Map<number, number>();
  for (const ids of selections) for (const id of new Set(ids)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()].filter(([, count]) => count * 2 > runs).map(([id]) => id);
}
