import type pg from "pg";
import type { GroupTrace, Procedure, Researcher, RouterConfig, StageConfig } from "dualcontext_domain/common";
import { routeProceduresByKeyword, routeResearchersByKeyword, settleAll, settled, type Selection } from "dualcontext_domain/server";
import type { ModelClient } from "../model/index.js";
import { readRouterConfig } from "./config/index.js";
import { readRouting, type Routing } from "./groups/index.js";
import { researcherLanes, type Lane } from "./lanes/index.js";
import { runPipeline, type PipelineOptions } from "./pipeline/index.js";
import { splitWithConfig } from "./split/index.js";
import type { EmbeddingText, StepEnv } from "./steps/types.js";
import { researcherLine, researcherText } from "./text/index.js";
import { embeddingKey, routingTextVectors } from "./vectors/index.js";
import { usageScope, withUsage } from "../tokens/scope/index.js";

export { readRouterConfig } from "./config/index.js";
export type { Lane } from "./lanes/index.js";

type Table = "researchers" | "procedures";

/** 조사원 라우팅 벡터를 얻는 방법: 조사원마다 textOf(조사원) 글의 벡터(입력 순서). */
export type ResearcherVectors = (researchers: Researcher[], textOf: (researcher: Researcher) => string) => Promise<number[][]>;
/** 조사원 갈래 파이프라인의 바깥 세계(질의 하나). 같은 질의의 갈래들과 반복 판정이 질의 임베딩을 함께 쓴다. */
export type ResearcherEnv = Omit<StepEnv<Researcher>, "scores">;

export type SelectorOptions = {
  /** 설정을 읽는 방법. 기본은 DB 의 저장된 설정이다. 관리자 라우팅 미리보기는 저장하지 않은 설정을 넘긴다. */
  config?: () => Promise<RouterConfig>;
  /** 조사원 그룹과 라우터 인스턴스를 읽는 방법. 기본은 DB 의 저장된 것이다. 미리보기는 저장하지 않은 라우터를 덮어쓴 것을 넘긴다. */
  routing?: () => Promise<Routing>;
  /**
   * 조사원 라우팅 벡터(이름 + 설명 + 키워드 글). 기본은 DB 캐시(조사원 행의 embedding · embedding_key 를 읽고, 글이 바뀌었으면 계산해 쓴다).
   * 작성 점검(authoring/draft)은 캐시를 읽기만 하고 쓰지 않는 메모리 계산을 넘긴다.
   */
  researcherVectors?: ResearcherVectors;
  /** R4 글(routing.embeddingText · examples) 벡터. 기본은 프로세스 메모리 캐시(routing/vectors). DB 에 쓰지 않는다. */
  textVectors?: (texts: string[]) => Promise<number[][]>;
};

/** 질의 분해와 조사원 라우팅(1단계), 프로시저 라우팅(2단계)을 라우터 설정의 단계 파이프라인대로 수행한다. */
export function createSelectors(pool: pg.Pool, model: ModelClient, options: SelectorOptions = {}) {
  const readConfig = options.config ?? (() => readRouterConfig(pool));
  const readGroups = options.routing ?? (() => readRouting(pool));
  const researcherVectors: ResearcherVectors = options.researcherVectors ?? ((items, textOf) => embeddingsFor("researchers", items, textOf));
  const textVectors = options.textVectors ?? ((texts: string[]) => routingTextVectors.vectors(model, texts));

  /** 항목별 임베딩을 DB 에 캐시한다. 글이나 모델이 바뀌면 키가 달라져 다시 계산한다. */
  async function embeddingsFor<T extends { id: number }>(table: Table, items: T[], textOf: (item: T) => string) {
    const modelName = (await model.settings()).embedding.model;
    const keys = items.map((item) => embeddingKey(modelName, textOf(item)));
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

  /**
   * 임베딩 단계의 후보 벡터. text 가 "embedding-text"(R4)이면 routing.embeddingText 가 있는 조사원만 그 글을 메모리 캐시로 계산하고,
   * 나머지는 기존 글(DB 캐시)이다. 생략 · "combined" 이면 기존과 같다.
   */
  async function researcherVectorsFor(items: Researcher[], text?: EmbeddingText): Promise<number[][]> {
    const custom = text === "embedding-text" ? items.map((item) => item.routing?.embeddingText?.trim() ?? "") : [];
    if (!custom.some((value) => value !== "")) return researcherVectors(items, researcherText);
    const plain = items.filter((_item, index) => custom[index] === "");
    const [plainVectors, customVectors] = await Promise.all([plain.length > 0 ? researcherVectors(plain, researcherText) : [], textVectors(custom.filter((value) => value !== ""))]);
    let [p, c] = [0, 0];
    return items.map((_item, index) => (custom[index] === "" ? plainVectors[p++] : customVectors[c++]));
  }

  /** R4 예시 질의 벡터(후보마다 목록). 예시가 하나도 없으면 모델을 부르지 않는다. */
  async function examplesFor(items: Researcher[]): Promise<number[][][]> {
    const lists = items.map((item) => (item.routing?.examples ?? []).map((example) => example.trim()).filter((example) => example !== ""));
    const flat = await textVectors(lists.flat());
    let offset = 0;
    return lists.map((list) => flat.slice(offset, (offset += list.length)));
  }

  /** 질의 하나의 조사원 갈래 환경. 질의 임베딩은 이 환경을 쓰는 모든 갈래 · 반복이 한 번만 계산한다. */
  function researcherEnv(query: string): ResearcherEnv {
    return {
      query,
      embedQuery: queryEmbedder(query),
      vectorsOf: researcherVectorsFor,
      examplesOf: examplesFor,
      chat: (prompt: string) => model.chat(prompt),
      line: researcherLine,
      keywordTopK: (items: Researcher[], topK: number) => routeResearchersByKeyword(query, items, topK).selected
    };
  }

  /**
   * 갈래 하나의 판정. 그 안의 채팅 호출에 갈래 이름을 달고(질의 임베딩은 갈래가 함께 쓰므로 달지 않는다), 판정 결과(후보 수 · 고른 수)를 장부에 남긴다.
   * stage 를 주면 갈래의 단계 대신 그것으로 돈다(작성 점검이 임베딩 단계까지만 돌릴 때).
   */
  async function runLane(lane: Lane, env: ResearcherEnv, laneOptions: PipelineOptions & { stage?: StageConfig } = {}): Promise<Selection<Researcher>> {
    const { stage = lane.stage, ...pipelineOptions } = laneOptions;
    const selection = await runPipeline(stage, lane.candidates, { ...env, chat: (prompt: string) => withUsage({ router: lane.name }, () => env.chat(prompt)) }, pipelineOptions);
    const { ledger, node = "query" } = usageScope();
    if (lane.candidates.length > 0) ledger?.route({ node, router: lane.name, candidates: lane.candidates.length, selected: selection.selected.length });
    return selection;
  }

  return {
    researcherEnv,
    runLane,
    /** 지금 라우팅 설정(그룹 · 라우터)으로 조사원을 갈래로 나눈다. */
    async lanes(researchers: Researcher[]) {
      return researcherLanes(await readGroups(), researchers);
    },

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
      const { groups: lanes, individual } = researcherLanes(routing, researchers);
      const env = researcherEnv(query);
      const pipelineOptions = options.part ? { part: { topK: config.split.partTopK } } : {};
      // 그룹별 파이프라인과 조사원별 파이프라인은 병렬이고, 하나가 실패해도 시작한 쪽이 모두 정착한 뒤 던진다.
      const groupPromise = settleAll(lanes.map((lane) => runLane(lane, env, pipelineOptions)));
      const judgedPromise = settleAll(individual.map((lane) => runLane(lane, env, pipelineOptions)));
      await settled([groupPromise, judgedPromise]);
      const [byGroup, judged] = [await groupPromise, await judgedPromise];
      const scores = [...byGroup.flatMap((selection) => selection.scores ?? []), ...judged.flatMap((selection) => selection.scores ?? [])];
      const groups: GroupTrace[] = lanes
        .map((lane, index) => ({ groupId: lane.groupId, group: lane.name, router: lane.router, mode: byGroup[index].mode, steps: byGroup[index].steps ?? [], selected: byGroup[index].selected.map((researcher) => researcher.name), members: lane.candidates.length }))
        .filter((entry, index) => index === 0 || entry.members > 0)
        .map(({ members: _members, ...entry }) => entry);
      return {
        mode: byGroup[0].mode,
        selected: [...byGroup.flatMap((selection) => selection.selected), ...individual.filter((_lane, index) => judged[index].selected.length > 0).map((lane) => lane.candidates[0])],
        scores: scores.length > 0 ? scores : undefined,
        steps: byGroup[0].steps,
        groups,
        individual: individual.map((lane, index) => ({ researcher: lane.name, selected: judged[index].selected.length > 0, mode: judged[index].mode, steps: judged[index].steps ?? [] }))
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
