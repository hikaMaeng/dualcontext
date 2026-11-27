// 데이터셋 저장소(담당 D): datasets · dataset_builds 행 ↔ 도메인 Dataset · DatasetBuild. 조사원 참조(config.datasetId)와 준비 상태를 계산한다.
import type pg from "pg";
import {
  datasetLimitDefaults,
  type Dataset,
  type DatasetBuild,
  type DatasetBuildErrorCode,
  type DatasetBuildStatus,
  type DatasetInput,
  type DatasetReadiness,
  type Researcher
} from "dualcontext_domain/common";
import { describeVectorTable, dropBuildTable, hasEmbeddedRow } from "../store/index.js";

/** 이름 중복(라우터가 409). */
export class DatasetNameTaken extends Error {}
/** 입력이 저장할 수 없는 상태(라우터가 400). */
export class DatasetInvalid extends Error {}

export const finalStatuses: readonly DatasetBuildStatus[] = ["ready", "failed", "cancelled"];

type BuildRow = {
  id: number;
  dataset_id: number;
  status: DatasetBuildStatus;
  documents_read: number;
  chunks_made: number;
  vectors_stored: number;
  vectors_copied: number;
  documents_skipped: number;
  expected_documents: number | null;
  error: string | null;
  error_code: DatasetBuildErrorCode | null;
  usage: DatasetBuild["usage"];
  snapshot: DatasetBuild["snapshot"];
  revision: DatasetBuild["revision"];
  table_name: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
};

const iso = (value: Date | null) => (value === null ? null : value.toISOString());

export function toBuild(row: BuildRow): DatasetBuild {
  return {
    id: row.id,
    datasetId: row.dataset_id,
    status: row.status,
    counts: {
      documentsRead: row.documents_read,
      chunksMade: row.chunks_made,
      vectorsStored: row.vectors_stored,
      vectorsCopied: row.vectors_copied,
      documentsSkipped: row.documents_skipped
    },
    expectedDocuments: row.expected_documents,
    error: row.error,
    errorCode: row.error_code ?? null,
    usage: row.usage ?? null,
    snapshot: row.snapshot,
    revision: row.revision,
    table: row.table_name,
    createdAt: row.created_at.toISOString(),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at)
  };
}

export const buildColumns = `b.id, b.dataset_id, b.status, b.documents_read, b.chunks_made, b.vectors_stored, b.vectors_copied, b.documents_skipped,
  b.expected_documents, b.error, b.error_code, b.usage, b.snapshot, b.revision, b.table_name, b.created_at, b.started_at, b.finished_at`;

/**
 * 준비 상태: 행이 있는 활성 빌드가 있으면 ready(재빌드 중이어도). 활성 빌드가 없거나 행이 0개면 열린 빌드 → building,
 * 마지막 빌드 실패 → failed, 그 밖(빌드 없음 · 취소 · 행 0개 활성 빌드) → empty.
 * activeHasRows: 활성 빌드 없음 = null, 있으면 그 테이블에 임베딩된 행이 있는지(activeRows 가 정한다).
 */
export function readinessFrom(activeHasRows: boolean | null, latestStatus: DatasetBuildStatus | null, hasOpenBuild: boolean): DatasetReadiness {
  if (activeHasRows === true) return "ready";
  if (hasOpenBuild) return "building";
  if (latestStatus === "failed") return "failed";
  return "empty";
}

/** 활성 빌드의 행 정보(질의 열 active_vectors · active_table). */
type ActiveRow = { active_build_id: number | null; active_vectors: number | null; active_table: string | null };

const activeColumns = `(select b.vectors_stored + b.vectors_copied from dataset_builds b where b.id = d.active_build_id) as active_vectors,
         (select b.table_name from dataset_builds b where b.id = d.active_build_id) as active_table`;

/**
 * 활성 빌드에 행이 있는지. 빌드가 센 벡터 수가 0보다 크면 그대로 true(질의 없음).
 * 0이면 테이블을 직접 본다(limit 1): 기존 테이블 출처는 등록 · 빌드 뒤에 옛 적재 스크립트가 행을 넣을 수 있어서,
 * 재시작 · 재빌드 없이 다음 읽기부터 ready 가 된다. 빌드 테이블은 바뀌지 않으므로 같은 결과(0행)다. 테이블이 없거나 읽기 실패 → false.
 */
async function activeRows(pool: pg.Pool, row: ActiveRow): Promise<boolean | null> {
  if (row.active_build_id === null) return null;
  if (Number(row.active_vectors ?? 0) > 0) return true;
  if (!row.active_table) return false;
  return hasEmbeddedRow(pool, row.active_table).catch(() => false);
}

// 조사원이 데이터셋을 가리키는 조건(pgvector 타입의 config.datasetId). 숫자가 아닌 값은 참조로 보지 않는다.
const referencing = `r.type = 'pgvector' and jsonb_typeof(r.config -> 'datasetId') = 'number'`;

const datasetSelect = `
  select d.*,
         (select row_to_json(x) from (select ${buildColumns} from dataset_builds b where b.dataset_id = d.id order by b.id desc limit 1) x) as latest,
         exists (select 1 from dataset_builds b where b.dataset_id = d.id and b.status not in ('ready', 'failed', 'cancelled')) as open_build,
         ${activeColumns},
         coalesce((select json_agg(json_build_object('id', r.id, 'name', r.name) order by r.id) from researchers r
                    where ${referencing} and (r.config ->> 'datasetId')::numeric = d.id), '[]') as used_by
    from datasets d`;

type DatasetRow = {
  id: number;
  name: string;
  description: string;
  source: Pick<Dataset, "source">["source"];
  mapping: Pick<Dataset, "mapping">["mapping"];
  chunking: Pick<Dataset, "chunking">["chunking"];
  embedding: Pick<Dataset, "embedding">["embedding"];
  limits: Partial<Pick<Dataset, "limits">["limits"]>;
  license: string | null;
  active_build_id: number | null;
  previous_build_id: number | null;
  created_at: Date;
  updated_at: Date;
  latest: (Omit<BuildRow, "created_at" | "started_at" | "finished_at"> & { created_at: string; started_at: string | null; finished_at: string | null }) | null;
  open_build: boolean;
  used_by: { id: number; name: string }[];
} & ActiveRow;

async function toDataset(pool: pg.Pool, row: DatasetRow): Promise<Dataset> {
  // row_to_json 은 시각을 문자열로 준다: Date 로 되돌려 toBuild 를 같이 쓴다.
  const latest = row.latest
    ? toBuild({ ...row.latest, created_at: new Date(row.latest.created_at), started_at: row.latest.started_at ? new Date(row.latest.started_at) : null, finished_at: row.latest.finished_at ? new Date(row.latest.finished_at) : null })
    : null;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    source: row.source,
    mapping: row.mapping,
    chunking: row.chunking,
    embedding: row.embedding,
    limits: { ...datasetLimitDefaults, ...row.limits },
    license: row.license,
    activeBuildId: row.active_build_id,
    previousBuildId: row.previous_build_id,
    readiness: readinessFrom(await activeRows(pool, row), latest?.status ?? null, row.open_build),
    latestBuild: latest,
    usedBy: row.used_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}

export async function listDatasets(pool: pg.Pool): Promise<Dataset[]> {
  const { rows } = await pool.query<DatasetRow>(`${datasetSelect} order by d.id`);
  return Promise.all(rows.map((row) => toDataset(pool, row)));
}

export async function getDataset(pool: pg.Pool, id: number): Promise<Dataset | null> {
  if (!Number.isInteger(id)) return null;
  const { rows } = await pool.query<DatasetRow>(`${datasetSelect} where d.id = $1`, [id]);
  return rows[0] ? toDataset(pool, rows[0]) : null;
}

/** 이름 중복은 오류(라우터가 409). 기존 테이블 출처는 차원을 DB 에서 읽어 embedding.dimensions 에 채운다. */
export async function saveDataset(pool: pg.Pool, id: number | null, input: DatasetInput): Promise<Dataset> {
  let embedding = input.embedding;
  if (input.source.kind === "table") {
    if (/^ds_u\d+_b\d+$/.test(input.source.table)) throw new DatasetInvalid("a build table cannot be a table source");
    const shape = await describeVectorTable(pool, input.source.table);
    if (!shape) throw new DatasetInvalid(`table ${input.source.table} does not have the fixed column shape`);
    embedding = { ...embedding, dimensions: shape.dimensions, mrlDimensions: shape.mrlDimensions };
  }
  const values = [
    input.name,
    input.description ?? "",
    JSON.stringify(input.source),
    input.mapping === null ? null : JSON.stringify(input.mapping),
    JSON.stringify(input.chunking),
    JSON.stringify(embedding),
    JSON.stringify({ ...datasetLimitDefaults, ...input.limits }),
    input.license ?? null
  ];
  try {
    const { rows } = await pool.query<{ id: number }>(
      id === null
        ? `insert into datasets (name, description, source, mapping, chunking, embedding, limits, license) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`
        : `update datasets set name = $1, description = $2, source = $3, mapping = $4, chunking = $5, embedding = $6, limits = $7, license = $8, updated_at = now()
            where id = $9 returning id`,
      id === null ? values : [...values, id]
    );
    if (!rows[0]) throw new DatasetInvalid("dataset not found");
    return (await getDataset(pool, rows[0].id)) as Dataset;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new DatasetNameTaken(`dataset name already exists: ${input.name}`);
    throw error;
  }
}

/** 조사원이 참조 중이면 { usedBy } 를 돌려주고 지우지 않는다. 지우면 빌드 테이블도 지운다(기존 테이블 출처의 테이블은 남긴다). 진행 중 빌드는 호출자가 먼저 취소한다. */
export async function deleteDataset(pool: pg.Pool, id: number): Promise<{ deleted: true } | { deleted: false; usedBy: { id: number; name: string }[] }> {
  const dataset = await getDataset(pool, id);
  if (!dataset) return { deleted: true };
  if (dataset.usedBy.length > 0) return { deleted: false, usedBy: dataset.usedBy };
  const { rows } = await pool.query<{ table_name: string }>("select table_name from dataset_builds where dataset_id = $1 and table_name is not null", [id]);
  await pool.query("delete from datasets where id = $1", [id]);
  for (const row of rows) await dropBuildTable(pool, row.table_name);
  return { deleted: true };
}

export async function getBuild(pool: pg.Pool, datasetId: number, buildId: number): Promise<DatasetBuild | null> {
  if (!Number.isInteger(datasetId) || !Number.isInteger(buildId)) return null;
  const { rows } = await pool.query<BuildRow>(`select ${buildColumns} from dataset_builds b where b.dataset_id = $1 and b.id = $2`, [datasetId, buildId]);
  return rows[0] ? toBuild(rows[0]) : null;
}

export async function listBuilds(pool: pg.Pool, datasetId: number, limit: number): Promise<DatasetBuild[]> {
  const { rows } = await pool.query<BuildRow>(`select ${buildColumns} from dataset_builds b where b.dataset_id = $1 order by b.id desc limit $2`, [datasetId, Math.max(1, Math.min(limit, 200))]);
  return rows.map(toBuild);
}

/** 데이터셋 id → 준비 상태. 없는 id 는 빠진다. */
export async function readinessOf(pool: pg.Pool, datasetIds: number[]): Promise<Map<number, DatasetReadiness>> {
  const ids = [...new Set(datasetIds.filter(Number.isInteger))];
  const readiness = new Map<number, DatasetReadiness>();
  if (ids.length === 0) return readiness;
  const { rows } = await pool.query<{ id: number; latest: DatasetBuildStatus | null; open_build: boolean } & ActiveRow>(
    `select d.id, d.active_build_id, ${activeColumns},
            (select b.status from dataset_builds b where b.dataset_id = d.id order by b.id desc limit 1) as latest,
            exists (select 1 from dataset_builds b where b.dataset_id = d.id and b.status not in ('ready', 'failed', 'cancelled')) as open_build
       from datasets d where d.id = any($1::int[])`,
    [ids]
  );
  for (const row of rows) readiness.set(row.id, readinessFrom(await activeRows(pool, row), row.latest, row.open_build));
  return readiness;
}

/** 조사원 config 의 데이터셋 id(데이터셋 조사원이 아니면 null). */
export function datasetIdOf(researcher: Pick<Researcher, "type" | "config">): number | null {
  const value = researcher.config.datasetId;
  return researcher.type === "pgvector" && typeof value === "number" && Number.isInteger(value) ? value : null;
}

/**
 * 데이터셋 조사원(config.datasetId)에 datasetReadiness 를 채운다(조사원 목록 응답 · 라우팅 후보 판단).
 * 그 밖의 조사원은 그대로 둔다. 가리키는 데이터셋이 없으면 empty.
 */
export async function withReadiness(pool: pg.Pool, researchers: Researcher[]): Promise<Researcher[]> {
  const ids = researchers.map(datasetIdOf).filter((id): id is number => id !== null);
  if (ids.length === 0) return researchers;
  const readiness = await readinessOf(pool, ids);
  return researchers.map((researcher) => {
    const id = datasetIdOf(researcher);
    return id === null ? researcher : { ...researcher, datasetReadiness: readiness.get(id) ?? "empty" };
  });
}

/** 라우팅 후보: 데이터셋 조사원 중 ready 가 아닌 것(활성 빌드 없음 · 활성 빌드 행 0개)을 뺀다. 증강 경로(augment/base 의 listResearchers 포트)가 부른다. */
export async function excludeUnready(pool: pg.Pool, researchers: Researcher[]): Promise<Researcher[]> {
  return (await withReadiness(pool, researchers)).filter((researcher) => researcher.datasetReadiness === undefined || researcher.datasetReadiness === "ready");
}
