import type pg from "pg";
import { augmentQuery, materialsCap, trimMaterials, type AugmentPorts, type Provided, type SourceLabeler } from "dualcontext_domain/server";
import { listProceduresOf } from "../../admin/procedures/index.js";
import { listResearchers } from "../../admin/researchers/index.js";
import { collect } from "../../collect/index.js";
import type { CollectQueues } from "../../collect/queues/index.js";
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
    listResearchers: () => listResearchers(deps.pool),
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
          ...(deps.runKey !== undefined ? { runKey: deps.runKey } : {})
        })
      ),
    writer: {
      mode: writer.mode,
      // 쌍 하나만 받는 호출(per_pair)은 그 조사원의 몫이다.
      write: (text, pairs, given) => {
        // 모델 라이터만: 자료가 이번 호출의 창에 남은 몫을 넘으면 줄인다(창 때문에 필요한 제약). 템플릿 라이터는 프롬프트가 없으므로 줄이지 않는다.
        // 실행 로그의 자료(pairs)는 줄이지 않는다.
        const limits = writer.usesModel ? deps.budget?.limits : null;
        let sent = pairs;
        if (limits) {
          const node = usageScope().node ?? "query";
          const provided = (given ?? []).reduce((sum, entry) => sum + countTokens(entry.context), 0);
          const cap = materialsCap(limits, provided, deps.budget?.capOf(node));
          const trimmed = trimMaterials(pairs, cap, text, countTokens);
          if (trimmed.trimmed) {
            sent = trimmed.pairs;
            deps.budget?.record({ node, kind: "materials", cap, before: trimmed.before, after: trimmed.after, method: "trimmed", attempts: 0, keys: { total: 0, kept: 0 }, priority: { total: 0, kept: 0 }, added: 0 });
          }
        }
        return withUsage({ stage: "writer", ...(pairs.length === 1 ? { researcher: pairs[0].researcher.name } : {}) }, () => writer.write(text, sent, given));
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
