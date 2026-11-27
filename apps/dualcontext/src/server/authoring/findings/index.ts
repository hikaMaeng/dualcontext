// 분석 기록(담당 E): routing_findings CRUD. 작성자에게 보이는 자료이며 설명을 자동으로 바꾸지 않는다.
import type pg from "pg";
import type { FindingStatus, FindingTargetKind, RoutingFinding, RoutingFindingInput, RoutingFindingPatch } from "dualcontext_domain/common";

export async function listFindings(pool: pg.Pool, filter: { targetKind?: FindingTargetKind; targetId?: number; status?: FindingStatus }): Promise<RoutingFinding[]> {
  throw new Error("not implemented: authoring/findings");
}

export async function createFinding(pool: pg.Pool, input: RoutingFindingInput): Promise<RoutingFinding> {
  throw new Error("not implemented: authoring/findings");
}

export async function updateFinding(pool: pg.Pool, id: number, patch: RoutingFindingPatch): Promise<RoutingFinding | null> {
  throw new Error("not implemented: authoring/findings");
}

export async function deleteFinding(pool: pg.Pool, id: number): Promise<boolean> {
  throw new Error("not implemented: authoring/findings");
}
