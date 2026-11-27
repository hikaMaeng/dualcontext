// 운영 통계(담당 F): 실행 로그(augment_runs, 최근 500건 보존)의 routing · pairs 에서 조사원별 선택 수, 자료 0 비율, 기준값 근처 탈락 질의.
import type pg from "pg";
import type { ResearcherOperationalStats } from "dualcontext_domain/common";

export async function operationalStats(pool: pg.Pool, researcherId: number, runs: number): Promise<ResearcherOperationalStats> {
  throw new Error("not implemented: authoring/stats");
}
