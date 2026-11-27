// 적재 작업(담당 D): queued → fetching → parsing → chunking → embedding → indexing → ready / failed / cancelled.
// 동시 빌드 1개, 나머지는 대기. 배치 단위로 커밋하고 cursor 로 이어 간다. 재시작하면 resume() 이 중단된 빌드를 이어 간다.
// 성공하면 활성 빌드를 바꾸고 테이블은 활성 + 직전 1개만 남긴다. 실패 · 취소 테이블은 빌드 종료 때 지운다.
// 상태: 진행 중인 빌드 하나의 AbortController. 키 = buildId, 범위 · 수명 = 프로세스 · 빌드 하나, 상한 = 1, 비우는 쪽 = 빌드 종료 시 이 모듈.
import type { DatasetBuild, DatasetBuildRequest } from "dualcontext_domain/common";
import type { DatasetContext } from "../types.js";

export type DatasetBuilder = {
  /** 새 빌드를 큐에 넣고 바로 돌려준다(queued). 빈 자리가 있으면 시작한다. */
  start: (datasetId: number, request: DatasetBuildRequest) => Promise<DatasetBuild>;
  /** 취소 요청. 끝난 빌드면 null. */
  cancel: (datasetId: number, buildId: number) => Promise<DatasetBuild | null>;
  /** 서버 시작 때: 중단된 빌드(최종 상태가 아닌 것)를 cursor 부터 이어 간다. 기다리지 않아도 된다. */
  resume: () => Promise<void>;
  /** 종료: 진행 중 빌드를 멈추고(다음 시작 때 이어 간다) 기다린다. */
  close: () => Promise<void>;
};

/** 서버가 하나 만든다. 만들 때는 아무것도 시작하지 않는다(resume 을 불러야 이어 간다). */
export function createDatasetBuilder(ctx: DatasetContext): DatasetBuilder {
  const pending = (name: string) => async (): Promise<never> => {
    throw new Error(`not implemented: datasets/build/${name}`);
  };
  return { start: pending("start"), cancel: pending("cancel"), resume: pending("resume"), close: async () => undefined };
}
