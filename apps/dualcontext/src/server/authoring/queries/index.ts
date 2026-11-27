// 점검 질의(담당 E): routing_queries CRUD, 평가 세트 가져오기, 실행 로그 후보, 로그 라벨 → 질의 복사.
import type pg from "pg";
import type { RoutingQuery, RoutingQueryCandidate, RoutingQueryImportRequest, RoutingQueryInput, RoutingQueryPatch, RunLabelRequest } from "dualcontext_domain/common";

/** researcherId: 그 조사원의 세트, null: 공통 세트(무관 질의 등). includeCommon 이면 공통 세트를 함께. */
export async function listQueries(pool: pg.Pool, researcherId: number | null, options: { includeCommon: boolean }): Promise<RoutingQuery[]> {
  throw new Error("not implemented: authoring/queries");
}

export async function createQueries(pool: pg.Pool, inputs: RoutingQueryInput[]): Promise<RoutingQuery[]> {
  throw new Error("not implemented: authoring/queries");
}

export async function updateQuery(pool: pg.Pool, id: number, patch: RoutingQueryPatch): Promise<RoutingQuery | null> {
  throw new Error("not implemented: authoring/queries");
}

export async function deleteQuery(pool: pg.Pool, id: number): Promise<boolean> {
  throw new Error("not implemented: authoring/queries");
}

export async function importQueries(pool: pg.Pool, request: RoutingQueryImportRequest): Promise<RoutingQuery[]> {
  throw new Error("not implemented: authoring/queries");
}

/** 실행 로그(augment_runs)에서 후보: 조사원 0개 · 대상 조사원 자료 0개 · 기준값 근처 탈락. 계획 아이템 질의는 planItem 으로 구분한다. */
export async function queryCandidates(pool: pg.Pool, researcherId: number, limit: number): Promise<RoutingQueryCandidate[]> {
  throw new Error("not implemented: authoring/queries");
}

/** 실행 로그의 라벨을 질의로 저장한다(질의 글 복사, kind "log", source.runId). 실행이 없으면 null. */
export async function labelFromRun(pool: pg.Pool, request: RunLabelRequest): Promise<RoutingQuery | null> {
  throw new Error("not implemented: authoring/queries");
}
