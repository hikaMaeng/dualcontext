// 기존 테이블 출처(담당 C): 고정 컬럼 형태(id, source_id, title, body, embedding vector(N), embedding_mrl vector(M)?)의 public 테이블.
// 차원은 DB(pg_attribute 의 atttypmod)에서 읽는다. 빌드 테이블(ds_u*_b*)과 시스템 테이블은 목록에서 뺀다.
import type { DatasetTableInfo } from "dualcontext_domain/common";
import type { DatasetContext } from "../../types.js";

/** `GET /dataset-tables` */
export async function listTables(ctx: DatasetContext): Promise<DatasetTableInfo[]> {
  throw new Error("not implemented: datasets/sources/table");
}

/** 한 테이블의 형태 검사 + 차원 · 행 수. 고정 형태가 아니면 오류. */
export async function describeTable(ctx: DatasetContext, table: string): Promise<DatasetTableInfo> {
  throw new Error("not implemented: datasets/sources/table");
}
