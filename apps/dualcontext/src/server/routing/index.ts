import { createHash } from "node:crypto";
import type pg from "pg";
import type { GroupTrace, Procedure, Researcher, RouterConfig, StageConfig } from "dualcontext_domain/common";
import { routeProceduresByKeyword, routeResearchersByKeyword, settleAll, settled, type Selection } from "dualcontext_domain/server";
import type { ModelClient } from "../model/index.js";
import { readRouterConfig } from "./config/index.js";
import { readRouting, type Routing } from "./groups/index.js";
import { runPipeline } from "./pipeline/index.js";
import { splitWithConfig } from "./split/index.js";
import { usageScope, withUsage } from "../tokens/scope/index.js";

export { readRouterConfig } from "./config/index.js";

type Table = "researchers" | "procedures";

export type SelectorOptions = {
  /** 설정을 읽는 방법. 기본은 DB 의 저장된 설정이다. 관리자 라우팅 미리보기는 저장하지 않은 설정을 넘긴다. */
  config?: () => Promise<RouterConfig>;
  /** 조사원 그룹과 라우터 인스턴스를 읽는 방법. 기본은 DB 의 저장된 것이다. 미리보기는 저장하지 않은 라우터를 덮어쓴 것을 넘긴다. */
  routing?: () => Promise<Routing>;
};

/** 질의 분해와 조사원 라우팅(1단계), 프로시저 라우팅(2단계)을 라우터 설정의 단계 파이프라인대로 수행한다. */
export function createSelectors(pool: pg.Pool, model: ModelClient, options: SelectorOptions = {}) {
  const readConfig = options.config ?? (() => readRouterConfig(pool));
  const readGroups = options.routing ?? (() => readRouting(pool));

  /** 항목별 임베딩을 DB 에 캐시한다. 글이나 모델이 바뀌면 키가 달라져 다시 계산한다. */
  async function embeddingsFor<T extends { id: number }>(table: Table, items: T[], textOf: (item: T) => string) {
    const modelName = (await model.settings()).embedding.model;
    const keys = items.map((item) => createHash("sha1").update(`${modelName}\n${textOf(item)}`).digest("hex"));
    const { rows } = await pool.query<{ id: number; embedding: number[] | null; embedding_key: string | null }>(
      `select id, embedding, embedding_key from ${table} where id = any($1)`,
      [items.map((item) => item.id)]
    );
    const stored = new Map(rows.map((row) => [row.id, row]));
    const stale = items.map((_item, index) => index).filter((index) => stored.get(items[index].id)?.embedding_key !== keys[index]);
    const fresh = stale.length > 0 ? await model.embed(stale.map((index) => textOf(items[index]))) : [];
    for (const [position, index] of stale.entries()) {
      await pool.query(`update ${table} set embedding = $2, embedding_key = $3 where id = $1`, [items[index].id, fresh[position], keys[index]]);
      stored.set(items[index].id, { id: items[index].id, embedding: fresh[position], embedding_key: keys[index] });
    }
    return items.map((item) => stored.get(item.id)?.embedding ?? []);
  }

  /** 질의 임베딩은 파이프라인 한 번 안에서 한 번만 계산한다. */
  function queryEmbedder(query: string) {
    let pending: Promise<number[]> | undefined;
    return () => (pending ??= model.embed([query]).then(([vector]) => vector));
  }

  return {
    /** 설정의 질의 분해 방법으로 질의를 나눈다. 나눌 곳이 없으면 질의 하나만 담아 돌려준다. */
    async split(query: string): Promise<string[]> {
      return (await splitWithConfig(query, (await readConfig()).split, model)).parts;
    },

    /**
     * 조사원 선택. 조사원은 그룹에 속하고 그룹은 라우터 인스턴스를 할당받는다. 그룹마다 자기 라우터의 파이프라인으로 자기 소속 조사원들 안에서만 고른다
     * (그룹 사이는 경쟁하지 않는다). 개별 라우터가 있는 조사원은 그룹의 후보 목록(카탈로그)에서 빠지고, 각자 자기 파이프라인으로
     * 「이 조사원 하나를 쓸지」만 따로 판정한다(남으면 포함). 모든 갈래의 결과는 합쳐져 같은 경로(수집 → 프로시저 매칭)로 이어진다.
     * 첫 그룹(기본 그룹)의 모드와 단계 기록이 결과의 mode · steps 이고, 그룹별 기록은 groups 에 담긴다.
     */
    async selectResearchers(query: string, researchers: Researcher[], options: { part?: boolean } = {}): Promise<Selection<Researcher>> {
      const [config, routing] = await Promise.all([readConfig(), readGroups()]);
      if (routing.groups.length === 0) throw new Error("no researcher groups: the default group is missing");
      const enabled = researchers.filter((researcher) => researcher.enabled);
      const individual = enabled.filter((researcher) => researcher.router);
      const env = {
        query,
        embedQuery: queryEmbedder(query),
        vectorsOf: (items: Researcher[]) => embeddingsFor("researchers", items, (r) => `${r.name}
${r.description}
${r.keywords.join(", ")}`),
        chat: (prompt: string) => model.chat(prompt),
        line: (r: Researcher, score?: number) => `id=${r.id} | ${r.name} | ${r.description}${score === undefined ? "" : ` | 유사도 ${score.toFixed(3)}`}`,
        keywordTopK: (items: Researcher[], topK: number) => routeResearchersByKeyword(query, items, topK).selected
      };
      const pipelineOptions = options.part ? { part: { topK: config.split.partTopK } } : {};
      // 알 수 없는 그룹의 조사원은 기본 그룹(첫 그룹)이 맡는다(외래 키가 있어 보통 생기지 않는다).
      const known = new Set(routing.groups.map((group) => group.id));
      const members = (groupId: number, isDefault: boolean) => enabled.filter((researcher) => !researcher.router && (researcher.groupId === groupId || (isDefault && !known.has(researcher.groupId))));
      const lanes = routing.groups.map((group, index) => {
        const router = routing.routers.find((entry) => entry.id === group.routerId);
        if (!router) throw new Error(`researcher group ${group.name} has no router (id ${group.routerId})`);
        return { group, router, candidates: members(group.id, index === 0) };
      });
      // 그룹별 파이프라인과 조사원별 파이프라인은 병렬이고, 하나가 실패해도 시작한 쪽이 모두 정착한 뒤 던진다.
      // 갈래마다 그 안의 채팅 호출에 갈래 이름을 달고(질의 임베딩은 갈래가 함께 쓰므로 달지 않는다), 판정 결과(후보 수 · 고른 수)를 장부에 남긴다.
      const judge = async (name: string, stage: StageConfig, candidates: Researcher[]) => {
        const selection = await runPipeline(stage, candidates, { ...env, chat: (prompt: string) => withUsage({ router: name }, () => model.chat(prompt)) }, pipelineOptions);
        const { ledger, node = "query" } = usageScope();
        if (candidates.length > 0) ledger?.route({ node, router: name, candidates: candidates.length, selected: selection.selected.length });
        return selection;
      };
      const groupPromise = settleAll(lanes.map((lane) => judge(lane.group.name, lane.router.stage, lane.candidates)));
      const judgedPromise = settleAll(individual.map((researcher) => judge(researcher.name, researcher.router as StageConfig, [researcher])));
      await settled([groupPromise, judgedPromise]);
      const [byGroup, judged] = [await groupPromise, await judgedPromise];
      const scores = [...byGroup.flatMap((selection) => selection.scores ?? []), ...judged.flatMap((selection) => selection.scores ?? [])];
      const groups: GroupTrace[] = lanes
        .map((lane, index) => ({ groupId: lane.group.id, group: lane.group.name, router: lane.router.name, mode: byGroup[index].mode, steps: byGroup[index].steps ?? [], selected: byGroup[index].selected.map((researcher) => researcher.name), members: lane.candidates.length }))
        .filter((entry, index) => index === 0 || entry.members > 0)
        .map(({ members: _members, ...entry }) => entry);
      return {
        mode: byGroup[0].mode,
        selected: [...byGroup.flatMap((selection) => selection.selected), ...individual.filter((_researcher, index) => judged[index].selected.length > 0)],
        scores: scores.length > 0 ? scores : undefined,
        steps: byGroup[0].steps,
        groups,
        individual: individual.map((researcher, index) => ({ researcher: researcher.name, selected: judged[index].selected.length > 0, mode: judged[index].mode, steps: judged[index].steps ?? [] }))
      };
    },

    async selectProcedures(query: string, researcher: Researcher, linked: Procedure[]): Promise<Selection<Procedure>> {
      const [config, routing] = await Promise.all([readConfig(), readGroups()]);
      // 그룹이 프로시저 라우터를 할당받았으면 그 라우터의 단계로, 아니면 공통 설정의 프로시저 단계로 고른다.
      const group = routing.groups.find((entry) => entry.id === researcher.groupId) ?? routing.groups[0];
      const assigned = group?.procedureRouterId == null ? undefined : routing.routers.find((entry) => entry.id === group.procedureRouterId);
      if (group?.procedureRouterId != null && !assigned) throw new Error(`researcher group ${group.name} has no procedure router (id ${group.procedureRouterId})`);
      // 기본 프로시저는 후보가 아니다(폴백으로만 붙는다). 범용 문구가 구체적 프로시저보다 앞서는 것을 막는다.
      const candidates = linked.filter((procedure) => procedure.enabled && procedure.id !== researcher.defaultProcedureId);
      return runPipeline(assigned?.stage ?? config.procedure, candidates, {
        query,
        embedQuery: queryEmbedder(query),
        vectorsOf: (items) => embeddingsFor("procedures", items, (p) => `${p.name}\n${p.appliesWhen.join(", ")}\n${p.impacts.join(" ")}\n${p.steps.join(" ")}`),
        chat: (prompt) => model.chat(prompt),
        line: (p, score) => `id=${p.id} | ${p.name} | 적용: ${p.appliesWhen.join(", ")} | 임팩트: ${p.impacts.join(" / ")}${score === undefined ? "" : ` | 유사도 ${score.toFixed(3)}`}`,
        keywordTopK: (items, topK) => routeProceduresByKeyword(query, items, topK).selected
      });
    }
  };
}
