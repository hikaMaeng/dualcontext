// 점검(담당 E): 저장하지 않은 초안으로 그 그룹의 실제 라우터를 돌려 질의마다 깔때기(후보 → 임베딩 → LLM → 수집)를 만든다.
// 임베딩 단계는 동기(runEmbeddingCheck), LLM · 수집 단계는 작업(CheckRunner: 진행률 · 취소, 결과는 routing_checks).
// 상태: 진행 중 점검의 AbortController. 키 = checkId, 범위 · 수명 = 프로세스 · 점검 하나, 상한 = 동시 점검 2개(나머지 queued), 비우는 쪽 = 점검 종료 시 이 모듈.
// 기록 보존: 조사원당 최근 retainedChecksPerResearcher 개(초과분은 새 기록을 넣을 때 이 모듈이 지운다).
import type { EmbeddingCheckRequest, RoutingCheck, RoutingCheckEstimate, RoutingCheckRequest, RoutingCheckResult } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";

/** 임베딩 단계만 계산한다(저장 값 · 임베딩 캐시 불변). 결과는 같은 설정의 실제 라우팅 임베딩 단계와 일치해야 한다. */
export async function runEmbeddingCheck(deps: Deps, request: EmbeddingCheckRequest): Promise<RoutingCheckResult> {
  throw new Error("not implemented: authoring/check/runEmbeddingCheck");
}

export type CheckRunner = {
  estimate: (request: RoutingCheckRequest) => Promise<RoutingCheckEstimate>;
  start: (request: RoutingCheckRequest) => Promise<RoutingCheck>;
  get: (id: number) => Promise<RoutingCheck | null>;
  /** 조사원(null = 새 초안 기록)의 최근 점검. stale 은 지금 설정의 fingerprint 와 비교해 채운다. */
  list: (researcherId: number | null) => Promise<RoutingCheck[]>;
  cancel: (id: number) => Promise<RoutingCheck | null>;
  /** 같은 질의 세트를 지금 설정으로 다시 돌린다(새 기록). */
  rerun: (id: number) => Promise<RoutingCheck | null>;
  /** 종료: 진행 중 점검을 취소(cancelled)하고 기다린다. */
  close: () => Promise<void>;
};

/** 서버가 하나 만든다. 만들 때는 아무것도 시작하지 않는다. */
export function createCheckRunner(deps: Deps): CheckRunner {
  const pending = (name: string) => async (): Promise<never> => {
    throw new Error(`not implemented: authoring/check/${name}`);
  };
  return { estimate: pending("estimate"), start: pending("start"), get: pending("get"), list: pending("list"), cancel: pending("cancel"), rerun: pending("rerun"), close: async () => undefined };
}
