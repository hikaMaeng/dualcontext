// 옛 ds_* 테이블의 데이터셋 이전(담당 D, 6단계). 서버 시작마다 돈다: 멱등이고 파괴적이지 않다.
// - 고정 컬럼 형태(id, source_id, title, body, embedding vector(N), embedding_mrl vector(M)?)의 `ds_*` 테이블(빌드 테이블 ds_u*_b* 제외)을
//   「기존 테이블」 출처 데이터셋으로 등록하고, 그 테이블을 가리키는 ready 빌드를 활성 빌드로 둔다. 테이블 자체는 읽기만 한다.
// - 이미 그 테이블을 출처로 하는 데이터셋이 있으면 건너뛴다(사용자가 고친 이름 · 모델을 덮어쓰지 않는다).
// - 옛 조사원(config.table)은 바꾸지 않는다: 같은 테이블 · 같은 검색 경로(collect/pgvector)로 결과가 그대로다.
// - 임베딩 모델은 빈 값(= AI 서버 설정 모델)으로 둔다: 옛 조사원이 질의를 임베딩하던 모델과 같다. 실제 모델을 알면 화면에서 고친다.
import type pg from "pg";
import { datasetChunkingDefaults, datasetLimitDefaults, type DatasetBuildSnapshot, type DatasetEmbedding, type DatasetSource, type SourceRevision } from "dualcontext_domain/common";
import { describeVectorTable, listTableNames } from "../store/index.js";

/** 옛 적재 스크립트 · 프리셋이 만드는 테이블 이름. */
export const legacyTablePattern = /^ds_[a-z0-9_]+$/;

/** 등록한 테이블 이름들(이미 등록된 것 · 형태가 아닌 것은 빠진다). */
export async function registerLegacyTables(pool: pg.Pool): Promise<string[]> {
  const registered: string[] = [];
  for (const table of await listTableNames(pool, legacyTablePattern)) {
    const shape = await describeVectorTable(pool, table);
    if (!shape) continue;
    const client = await pool.connect();
    try {
      await client.query("begin");
      // 여러 프로세스가 같이 시작해도 한 번만 등록한다.
      await client.query("select pg_advisory_xact_lock(hashtext('dataset-legacy-tables'))");
      const existing = await client.query("select 1 from datasets where source ->> 'kind' = 'table' and source ->> 'table' = $1", [table]);
      const nameTaken = await client.query("select 1 from datasets where name = $1", [table]);
      if (existing.rowCount !== 0 || nameTaken.rowCount !== 0) {
        await client.query("rollback");
        continue;
      }
      const source: DatasetSource = { kind: "table", table };
      const embedding: DatasetEmbedding = { model: "", dimensions: shape.dimensions, mrlDimensions: shape.mrlDimensions, documentPrefix: "", queryPrefix: "", inputLimit: null };
      const chunking = { ...datasetChunkingDefaults, method: "none" as const };
      const snapshot: DatasetBuildSnapshot = { source, mapping: null, chunking, embedding, limits: datasetLimitDefaults, tokenizer: "builtin" };
      const revision: SourceRevision = { kind: "table", rows: shape.rows };
      const { rows } = await client.query<{ id: number }>(
        `insert into datasets (name, description, source, mapping, chunking, embedding, limits) values ($1, '', $2, null, $3, $4, $5) returning id`,
        [table, JSON.stringify(source), JSON.stringify(chunking), JSON.stringify(embedding), JSON.stringify(datasetLimitDefaults)]
      );
      const datasetId = rows[0]!.id;
      const stored = Number((await client.query<{ count: string }>(`select count(embedding) as count from "${table}"`)).rows[0]?.count ?? 0);
      const build = await client.query<{ id: number }>(
        `insert into dataset_builds (dataset_id, status, documents_read, chunks_made, vectors_stored, expected_documents, snapshot, revision, table_name, started_at, finished_at)
         values ($1, 'ready', $2, $2, $3, $2, $4, $5, $6, now(), now()) returning id`,
        [datasetId, shape.rows, stored, JSON.stringify(snapshot), JSON.stringify(revision), table]
      );
      await client.query("update datasets set active_build_id = $2 where id = $1", [datasetId, build.rows[0]!.id]);
      await client.query("commit");
      registered.push(table);
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  return registered;
}

/** 테이블 이름 → 그 테이블을 출처로 하는 데이터셋 id(프리셋이 새 설치에서 데이터셋 조사원으로 만들 때 쓴다). */
export async function legacyDatasetIds(pool: pg.Pool): Promise<Map<string, number>> {
  const { rows } = await pool.query<{ id: number; table: string }>("select id, source ->> 'table' as table from datasets where source ->> 'kind' = 'table' order by id");
  const ids = new Map<string, number>();
  for (const row of rows) if (!ids.has(row.table)) ids.set(row.table, row.id);
  return ids;
}
