import type pg from "pg";
import { augmentQuery, inputShare, trimMaterials, type AugmentPorts, type Provided, type SourceLabeler } from "dualcontext_domain/server";
import { listProceduresOf } from "../../admin/procedures/index.js";
import { listResearchers } from "../../admin/researchers/index.js";
import { collect } from "../../collect/index.js";
import { excludeUnready } from "../../datasets/model/index.js";
import type { CollectQueues } from "../../collect/queues/index.js";
import type { QueryVectorCache } from "../../datasets/search/index.js";
import type { ModelClient } from "../../model/index.js";
import { createSelectors } from "../../routing/index.js";
import { countTokens } from "../../tokens/counter/index.js";
import { usageScope, withUsage } from "../../tokens/scope/index.js";
import type { RunBudget } from "../../budget/index.js";
import { createWriter, loadWriter } from "../../writer/index.js";

/** 서버가 가진 의존성 묶음. MCP 도구와 관리자 API 가 같은 것을 쓴다. */
export type Deps = {
  pool: pg.Pool;
  model: ModelClient;
  dataDir: string;
  /** 실행 취소 신호(실행마다 `startRun` 이 채운다). 수집기가 `fetch` · 파일 루프 · 대기에 쓴다. 모델 호출은 `model.forRun` 이 같은 신호로 취소한다. */
  signal?: AbortSignal;
  /** 조사원 수집의 종류별 작업 큐(서버가 하나 만든다). 있으면 모든 수집이 이 큐를 거친다. 시험에서만 비운다. */
  collectors?: CollectQueues;
  /** 큐의 공정성 단위(실행 번호). `startRun` 이 채운다. */
  runKey?: string;
  /** 이 실행의 컨텍스트 예산(`startRun` 이 채운다). 없으면 상한 없이 돈다. */
  budget?: RunBudget;
  /** 이 실행의 출처 번호표(`runAugment` 가 채운다). 아이템마다 라이터를 불러도 번호가 겹치지 않는다. 없으면 호출마다 1부터다. */
  sources?: SourceLabeler;
  /** 이 실행의 데이터셋 질의 벡터 공유(`runAugment` 가 채운다). 같은 모델 · 접두를 쓰는 데이터셋 조사원이 한 번만 임베딩한다. 없으면 조사원마다 임베딩한다. */
  queryVectors?: QueryVectorCache;
};

/**
 * 한 번의 기본 증강(조사원 라우팅 → 수집 → 프로시저 → 라이터). classic 모드가 이것 하나이고,
 * 계획 모드는 아이템마다 이것을 부른다(질의 = 아이템, provided = 사전 아이템 컨텍스트).
 * 계획기 어댑터(plan/ports)가 이 폴더를 가져가므로 진입점(augment/index)과 나눠 순환 import 를 피한다.
 */
export async function augment(deps: Deps, query: string, writerId?: number, provided?: Provided[], search?: string) {
  const selectors = createSelectors(deps.pool, deps.model);
  const writer = createWriter(deps.model, await loadWriter(deps.pool, writerId), deps.sources);
  const ports: AugmentPorts = {
    // 데이터셋 조사원 중 활성 빌드가 없는 것(준비 중 · 실패 · 빈 것)은 라우팅 후보에서 뺀다.
    listResearchers: async () => excludeUnready(deps.pool, await listResearchers(deps.pool)),
    listProceduresOf: (researcher) => listProceduresOf(deps.pool, researcher.id),
    // 단계마다 계측 꼬리표를 단다: 그 안의 모델 요청이 어느 일에 쓰였는지 장부에 남는다.
    split: (text) => withUsage({ stage: "split" }, () => selectors.split(text)),
    selectResearchers: (text, researchers, options) => withUsage({ stage: "researcher-routing" }, () => selectors.selectResearchers(text, researchers, options)),
    selectProcedures: (text, researcher, linked) => withUsage({ stage: "procedure-routing", researcher: researcher.name }, () => selectors.selectProcedures(text, researcher, linked)),
    collect: (researcher, text) =>
      withUsage({ stage: "collect", researcher: researcher.name }, () =>
        collect(deps.pool, deps.model, deps.dataDir, researcher, text, {
          ...(deps.signal ? { signal: deps.signal } : {}),
          ...(deps.collectors ? { queues: deps.collectors } : {}),
          ...(deps.runKey !== undefined ? { runKey: deps.runKey } : {}),
          ...(deps.queryVectors ? { queryVectors: deps.queryVectors } : {})
        })
      ),
    writer: {
      mode: writer.mode,
      // 쌍 하나만 받는 호출(per_pair)은 그 조사원의 몫이다.
      // 라이터가 취합하기 전에 조사원마다의 출력을 몫에 맞춰 자른다(템플릿 · 모델 라이터 공통). 실행 로그의 자료(pairs)는 자르지 않는다.
      limit: (pairs, given) => {
        const limits = deps.budget?.limits;
        if (!limits) return pairs;
        const node = usageScope().node ?? "query";
        // 이 노드의 조사원 예산 = 입력 예산 / (1 + 이번에 받는 의존 글 수). 조사원 하나의 몫 = 그것 / 선정된 조사원 수.
        const result = trimMaterials(pairs, inputShare(limits, (given ?? []).length), countTokens);
        for (const { name, before, after } of result.cut) deps.budget?.record({ node, kind: "materials", researcher: name, cap: result.share, before, after, method: "trimmed", attempts: 0, keys: { total: 0, kept: 0 }, priority: { total: 0, kept: 0 }, added: 0 });
        return result.pairs;
      },
      write: (text, pairs, given) => {
        // 노드의 출력 상한은 라이터에게 먼저 알린다. 지켰는지는 만든 뒤 세어 보고 넘으면 맞춘다(fit).
        const output = deps.budget?.capOf(usageScope().node ?? "query");
        return withUsage({ stage: "writer", ...(pairs.length === 1 ? { researcher: pairs[0].researcher.name } : {}) }, () => writer.write(text, pairs, given, output));
      }
    }
  };
  const given = provided && provided.length > 0 ? provided : undefined;
  const result = await (search === undefined ? augmentQuery(query, ports, given) : augmentQuery(query, ports, given, { search }));
  const { ledger, node = "query" } = usageScope();
  ledger?.materials(node, result.pairs);
  ledger?.context(node, result.context);
  return result;
}
