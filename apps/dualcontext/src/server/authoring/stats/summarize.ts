// 운영 통계의 순수 계산: 실행 행(조사원 하나 기준으로 DB 가 줄인 것)에서 선택 수 · 자료 0 비율 · 기준값 근처 탈락.
import type { ResearcherGroup, ResearcherOperationalStats, RouterInstance, StageConfig } from "dualcontext_domain/common";

/** 기준값(minScore)보다 이만큼 아래까지를 「근처」로 본다. 기준값 이상인데 마진 · topK 로 빠진 것도 근처 탈락에 넣는다. */
export const nearWindow = 0.05;
export const maxNearMisses = 20;

/** 실행 하나를 대상 조사원 기준으로 줄인 행. score: 실행의 routing.researchers 에 남은 임베딩 점수(없으면 null). */
export type StatsRow = {
  id: number;
  createdAt: string;
  query: string;
  /** 이 조사원이 쌍(pairs)에 들어갔는가(실행 로그 목록 필터와 같은 기준: researcher_names). */
  selected: boolean;
  /** 이 조사원 쌍들의 자료 수 합. */
  materials: number;
  score: number | null;
  /** 실행 당시 설정의 라우팅 스냅샷(settings.routing). 옛 행은 null. */
  routing: { groups: ResearcherGroup[]; routers: RouterInstance[] } | null;
};

/** 조사원이 보는 첫 임베딩 단계의 minScore. 개별 라우터가 있으면 그것, 아니면 그룹(없으면 첫 그룹) 라우터. 임베딩 단계가 없으면 null. */
export function thresholdOf(stage: StageConfig | null | undefined): number | null {
  const step = stage?.steps.find((entry) => entry.type === "embedding");
  return step && step.type === "embedding" ? step.minScore : null;
}

export function stageFor(routing: StatsRow["routing"], groupId: number): StageConfig | null {
  if (!routing || routing.groups.length === 0) return null;
  const group = routing.groups.find((entry) => entry.id === groupId) ?? routing.groups[0];
  return routing.routers.find((entry) => entry.id === group?.routerId)?.stage ?? null;
}

/**
 * rows 는 최신순. 기준값은 실행 자신의 스냅샷에서 읽고(그때의 라우터), 스냅샷이 없으면 fallback(지금 설정)을 쓴다.
 * 개별 라우터 조사원은 지금의 개별 라우터를 쓴다(실행 스냅샷에는 조사원별 라우터가 없다).
 */
export function summarize(researcherId: number, rows: StatsRow[], target: { groupId: number; router: StageConfig | null }, fallback: StatsRow["routing"]): ResearcherOperationalStats {
  const selected = rows.filter((row) => row.selected);
  const nearMisses = rows
    .flatMap((row) => {
      if (row.selected || row.score === null) return [];
      const threshold = thresholdOf(target.router ?? stageFor(row.routing ?? fallback, target.groupId));
      if (threshold === null || row.score < threshold - nearWindow) return [];
      return [{ runId: row.id, query: row.query, score: Number(row.score.toFixed(4)), threshold }];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, maxNearMisses);
  const times = rows.map((row) => row.createdAt).sort();
  return {
    researcherId,
    window: { runs: rows.length, from: times[0] ?? null, to: times[times.length - 1] ?? null },
    selected: selected.length,
    zeroMaterialRate: selected.length === 0 ? null : Number((selected.filter((row) => row.materials === 0).length / selected.length).toFixed(4)),
    nearMisses
  };
}
