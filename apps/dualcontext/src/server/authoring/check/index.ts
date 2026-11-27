// 점검(담당 E): 저장하지 않은 초안으로 그 그룹의 실제 라우터를 돌려 질의마다 깔때기(후보 → 임베딩 → LLM → 수집)를 만든다.
// 임베딩 단계는 동기(runEmbeddingCheck), LLM · 수집 단계는 작업(CheckRunner: 진행률 · 취소, 결과는 routing_checks).
// 폴더: evaluate(갈래 실행 · 탈락 이유) · metrics(지표) · snapshot(설정 스냅샷 · 오래됨 키) · store(routing_checks) · runner(작업 대기열).
import type { EmbeddingCheckRequest, RoutingCheckResult } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import { createLedger } from "../../tokens/ledger/index.js";
import { withUsage } from "../../tokens/scope/index.js";
import { defaultCheckPorts, evaluateQueries, planCheck, type CheckPorts } from "./evaluate/index.js";
import { checkResult } from "./metrics/index.js";
import { createCheckRunner as createRunner, resolveQueries, type CheckRunner } from "./runner/index.js";

export { CheckQueueFull, maxQueuedChecks, type CheckRunner } from "./runner/index.js";
export { defaultCheckPorts, type CheckPorts } from "./evaluate/index.js";

/**
 * 임베딩 단계만 계산한다(저장 값 · 임베딩 캐시 불변). 결과는 같은 설정의 실제 라우팅 임베딩 단계와 일치해야 한다.
 * 저장된 상태의 같은 판정(baseline)도 함께 계산한다(임베딩만이라 싸다): 「다른 조사원이 잃은 질의」가 글을 고칠 때마다 보인다.
 */
export async function runEmbeddingCheck(deps: Deps, request: EmbeddingCheckRequest, ports: CheckPorts = defaultCheckPorts(deps)): Promise<RoutingCheckResult> {
  // 요청 하나의 토큰 장부(응답 usage).
  const ledger = createLedger();
  return withUsage({ ledger, stage: "authoring" }, async () => {
    const plan = await planCheck(ports, request.draft);
    const queries = await resolveQueries(deps, plan.saved ? request.draft.id : null, request.queries);
    const evaluation = await evaluateQueries(deps, ports, { plan, queries, stages: ["embedding"], repeats: 1, baseline: true });
    const usage = ledger.snapshot();
    ledger.close();
    return checkResult(evaluation.rows, evaluation.baselineRows, usage);
  });
}

/** 서버가 하나 만든다. 만들 때는 아무것도 시작하지 않는다. ports 는 시험이 바꿔 끼운다. */
export function createCheckRunner(deps: Deps, ports: CheckPorts = defaultCheckPorts(deps)): CheckRunner {
  return createRunner(deps, ports);
}
