// 데이터셋 저장소(담당 D): datasets · dataset_builds 행 ↔ 도메인 Dataset · DatasetBuild. 조사원 참조(config.datasetId)와 준비 상태를 계산한다.
import type pg from "pg";
import type { Dataset, DatasetBuild, DatasetInput, DatasetReadiness, Researcher } from "dualcontext_domain/common";

export async function listDatasets(pool: pg.Pool): Promise<Dataset[]> {
  throw new Error("not implemented: datasets/model");
}

export async function getDataset(pool: pg.Pool, id: number): Promise<Dataset | null> {
  throw new Error("not implemented: datasets/model");
}

/** 이름 중복은 오류(라우터가 409). 기존 테이블 출처는 차원을 DB 에서 읽어 embedding.dimensions 에 채운다. */
export async function saveDataset(pool: pg.Pool, id: number | null, input: DatasetInput): Promise<Dataset> {
  throw new Error("not implemented: datasets/model");
}

/** 조사원이 참조 중이면 { usedBy } 를 돌려주고 지우지 않는다. 지우면 빌드 테이블도 지운다. */
export async function deleteDataset(pool: pg.Pool, id: number): Promise<{ deleted: true } | { deleted: false; usedBy: { id: number; name: string }[] }> {
  throw new Error("not implemented: datasets/model");
}

export async function getBuild(pool: pg.Pool, datasetId: number, buildId: number): Promise<DatasetBuild | null> {
  throw new Error("not implemented: datasets/model");
}

export async function listBuilds(pool: pg.Pool, datasetId: number, limit: number): Promise<DatasetBuild[]> {
  throw new Error("not implemented: datasets/model");
}

/** 데이터셋 id → 준비 상태. 없는 id 는 빠진다. */
export async function readinessOf(pool: pg.Pool, datasetIds: number[]): Promise<Map<number, DatasetReadiness>> {
  throw new Error("not implemented: datasets/model");
}

/**
 * 데이터셋 조사원(config.datasetId)에 datasetReadiness 를 채운다(조사원 목록 응답 · 라우팅 후보 판단).
 * 그 밖의 조사원은 그대로 둔다.
 */
export async function withReadiness(pool: pg.Pool, researchers: Researcher[]): Promise<Researcher[]> {
  throw new Error("not implemented: datasets/model");
}

/** 라우팅 후보: 데이터셋 조사원 중 ready 가 아닌 것(활성 빌드 없음)을 뺀다. 증강 경로(augment/base 의 listResearchers 포트)가 부른다. */
export async function excludeUnready(pool: pg.Pool, researchers: Researcher[]): Promise<Researcher[]> {
  throw new Error("not implemented: datasets/model");
}
