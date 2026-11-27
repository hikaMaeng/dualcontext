// R1 인수 기준: 「저장 없이 점검되고 저장 값 · 임베딩 캐시가 불변. 결과가 같은 설정의 실제 라우팅과 임베딩 단계에서 일치」.
import assert from "node:assert/strict";
import test from "node:test";
import type { Researcher, ResearcherDraft, RouterConfig, RouterStep, StageConfig } from "dualcontext_domain/common";
import { selectForQuery } from "dualcontext_domain/server";
import type { Deps } from "../../../augment/index.js";
import type { ModelClient } from "../../../model/index.js";
import { defaultRouterConfig } from "../../../routing/config/index.js";
import type { Routing } from "../../../routing/groups/index.js";
import { createSelectors } from "../../../routing/index.js";
import { researcherText } from "../../../routing/text/index.js";
import { embeddingKey } from "../../../routing/vectors/index.js";
import { withDraft } from "../../draft/index.js";
import { defaultCheckPorts, runEmbeddingCheck, type CheckPorts } from "../index.js";

const vocab = ["날씨", "기온", "법", "판례", "요리", "레시피", "주식", "환율", "여행", "코드"];
/** 글 → 어휘 축 벡터(+ 작은 상수 축). 단어가 겹칠수록 코사인이 크다. */
const vectorOf = (text: string) => [...vocab.map((word) => (text.includes(word) ? 1 : 0)), 0.2];

const researcher = (id: number, name: string, description: string, keywords: string[] = []): Researcher => ({
  id, name, description, keywords, enabled: true, type: "folder", config: {}, procedureIds: [], defaultProcedureId: null, groupId: 1, router: null, routing: null
});
const saved = [researcher(1, "기상", "날씨 기온 관측"), researcher(2, "법률", "법 판례"), researcher(3, "요리", "요리 레시피"), researcher(4, "시장", "주식 환율 여행 코드")];
const draftOf = (over: Partial<ResearcherDraft> = {}): ResearcherDraft => ({ id: 2, name: "법률", description: "판례 해설과 날씨 소송", keywords: ["판례"], type: "folder", config: {}, groupId: 1, enabled: true, router: null, routing: null, ...over });
const embeddingStep = (extra: Partial<Extract<RouterStep, { type: "embedding" }>> = {}): RouterStep => ({ type: "embedding", topK: 2, minScore: 0.3, margin: 0.4, parts: true, onError: "none", ...extra });
const routingOf = (stage: StageConfig): Routing => ({ groups: [{ id: 1, name: "전역", description: "", routerId: 1, procedureRouterId: null }], routers: [{ id: 1, name: "전역 라우터", stage }] });

/** 가짜 DB: 모든 SQL 을 기록한다. 저장된 조사원 행과, 저장된 글로 계산한 임베딩 캐시를 돌려준다. */
function fakeDeps() {
  const statements: string[] = [];
  const embedded: string[] = [];
  const model = {
    settings: async () => ({ embedding: { model: "fake-embed", baseUrl: "", apiKey: "" }, chat: { model: "fake-chat", baseUrl: "", apiKey: "" } }),
    embed: async (texts: string[]) => {
      embedded.push(...texts);
      return texts.map(vectorOf);
    },
    chat: async () => "[]"
  } as unknown as ModelClient;
  const pool = {
    query: async (text: string, values: unknown[] = []) => {
      statements.push(text);
      if (/from researchers r/.test(text)) return { rows: saved };
      if (/select id, embedding, embedding_key from researchers/.test(text)) {
        const ids = values[0] as number[];
        return { rows: saved.filter((entry) => ids.includes(entry.id)).map((entry) => ({ id: entry.id, embedding: vectorOf(researcherText(entry)), embedding_key: embeddingKey("fake-embed", researcherText(entry)) })) };
      }
      return { rows: [] };
    }
  };
  const deps = { pool, model, dataDir: "" } as unknown as Deps;
  return { deps, statements, embedded };
}

const portsOf = (deps: Deps, stage: StageConfig, config: RouterConfig = defaultRouterConfig()): CheckPorts => ({ ...defaultCheckPorts(deps), routable: async (list) => list, routing: async () => routingOf(stage), config: async () => config });
const queries = ["오늘 날씨 기온", "판례 해설", "요리 레시피 추천", "주식 환율 전망", "날씨 소송 판례", "여행 코드"].map((text) => ({ researcherId: 2, text, kind: "manual" as const, purpose: "tune" as const, expect: "select" as const, expectedOthers: [], source: {} }));

test("초안 점검은 DB 에 쓰지 않는다: 조사원 행 · 임베딩 캐시(embedding · embedding_key) 불변", async () => {
  const { deps, statements, embedded } = fakeDeps();
  const draft = draftOf();
  await runEmbeddingCheck(deps, { draft, queries }, portsOf(deps, { steps: [embeddingStep()] }));
  assert.ok(statements.length > 0);
  assert.deepEqual(statements.filter((text) => /^\s*(insert|update|delete|alter|create|drop)\b/i.test(text)), [], "쓰기 문장이 없다");
  assert.ok(embedded.includes(researcherText(draft)), "바뀐 초안 글은 메모리에서 계산한다");
  for (const entry of saved.filter((item) => item.id !== 2)) assert.ok(!embedded.includes(researcherText(entry)), `${entry.name}: 캐시가 맞으면 다시 계산하지 않는다`);
});

test("임베딩 단계 결과가 같은 설정의 실제 라우팅(selectResearchers)과 일치한다: 선택 · 점수", async () => {
  const stages: StageConfig[] = [
    { steps: [embeddingStep()] },
    { steps: [embeddingStep({ topK: 1, minScore: 0.1, margin: 1 })] },
    { steps: [embeddingStep({ topK: 3, minScore: 0.5, margin: 0.05 })] },
    // LLM 이 뒤에 있으면 점검의 임베딩 단계는 LLM 앞까지다. 실제 라우팅은 같은 설정의 임베딩 단계만 돌려 비교한다.
    { steps: [embeddingStep({ topK: 2, minScore: 0.2, margin: 0.3 }), { type: "llm", topK: 1, prompt: "{{candidates}}", showScores: false, allowNone: true, parts: false, onError: "skip" }] }
  ];
  const reasons = new Set<string | null | undefined>();
  for (const draft of [draftOf(), draftOf({ id: null, name: "새 날씨", description: "날씨 기온 예보", keywords: [] })]) {
    for (const stage of stages) {
      const { deps } = fakeDeps();
      const result = await runEmbeddingCheck(deps, { draft, queries }, portsOf(deps, stage));
      const embeddingOnly = { steps: stage.steps.filter((step) => step.type !== "llm") };
      const actual = fakeDeps();
      const selectors = createSelectors(actual.deps.pool, actual.deps.model, { config: async () => defaultRouterConfig(), routing: async () => routingOf(embeddingOnly) });
      const targetId = draft.id ?? -1;
      for (const [index, query] of queries.entries()) {
        const real = await selectors.selectResearchers(query.text, withDraft(saved, draft));
        const row = result.rows[index];
        const realScore = real.scores?.find((entry) => entry.id === targetId)?.score ?? null;
        assert.equal(row.selected, real.selected.some((entry) => entry.id === targetId), `${query.text}: 선택 일치`);
        assert.equal(row.funnel.embedding?.passed, real.selected.some((entry) => entry.id === targetId), `${query.text}: 임베딩 통과 일치`);
        assert.equal(row.funnel.embedding?.score, realScore, `${query.text}: 점수 일치`);
        reasons.add(row.funnel.embedding?.reason);
        assert.deepEqual(row.selectedOthers.sort(), real.selected.filter((entry) => entry.id !== targetId).map((entry) => entry.name).sort(), `${query.text}: 다른 선택 일치`);
      }
    }
  }
});

test("탈락 이유와 경쟁 조사원: minScore · margin · topK, 후보가 아니면 not-candidate", async () => {
  const { deps } = fakeDeps();
  const one = (text: string) => [{ ...queries[0], text }];
  const below = await runEmbeddingCheck(deps, { draft: draftOf({ description: "판례" }), queries: one("요리 레시피") }, portsOf(deps, { steps: [embeddingStep({ minScore: 0.5, margin: 1 })] }));
  assert.equal(below.rows[0].funnel.embedding?.reason, "below-min-score");
  assert.equal(below.rows[0].funnel.embedding?.competitors[0]?.name, "요리");
  const margin = await runEmbeddingCheck(deps, { draft: draftOf({ description: "판례 요리" }), queries: one("요리 레시피") }, portsOf(deps, { steps: [embeddingStep({ minScore: 0, margin: 0.05, topK: 5 })] }));
  assert.equal(margin.rows[0].funnel.embedding?.reason, "margin");
  const topK = await runEmbeddingCheck(deps, { draft: draftOf({ name: "요리책", description: "요리 레시피", keywords: [] }), queries: one("요리 레시피") }, portsOf(deps, { steps: [embeddingStep({ minScore: 0, margin: 1, topK: 1 })] }));
  // 「요리」(3)와 초안(2)의 글 벡터가 같아 동점이다. 동점의 순서는 후보 순서이므로 2 가 먼저 통과한다.
  assert.equal(topK.rows[0].funnel.embedding?.passed, true);
  const third = await runEmbeddingCheck(deps, { draft: draftOf({ description: "날씨 요리" }), queries: one("요리 레시피") }, portsOf(deps, { steps: [embeddingStep({ minScore: 0, margin: 1, topK: 1 })] }));
  assert.equal(third.rows[0].funnel.embedding?.reason, "top-k");
  const disabled = await runEmbeddingCheck(deps, { draft: draftOf({ enabled: false }), queries: one("판례 해설") }, portsOf(deps, { steps: [embeddingStep()] }));
  assert.equal(disabled.rows[0].funnel.embedding?.reason, "not-candidate");
  assert.equal(disabled.rows[0].selected, false);
});

test("빼앗기 검사: 저장된 상태에서 선택되던 다른 조사원이 초안 뒤에 빠지면 stolen 에 남는다(전/후 지표)", async () => {
  const { deps } = fakeDeps();
  const stage = { steps: [embeddingStep({ topK: 1, minScore: 0, margin: 1 })] };
  const result = await runEmbeddingCheck(deps, { draft: draftOf({ id: null, name: "환율 분석", description: "주식 환율", keywords: [] }), queries: [{ ...queries[0], researcherId: null, text: "주식 환율", expect: "avoid", kind: "neighbor" }] }, portsOf(deps, stage));
  assert.deepEqual(result.metrics.all.stolen, [{ query: "주식 환율", from: "시장" }]);
  assert.equal(result.metrics.all.neighborFalseRate, 1);
  assert.equal(result.baseline?.all.neighborFalseRate, 0, "초안 전에는 선택되지 않았다");
  assert.deepEqual(result.baseline?.all.stolen, []);
});

const llmFirst: StageConfig = { steps: [{ type: "llm", topK: 2, prompt: "{{candidates}}", showScores: false, allowNone: true, parts: false, onError: "none" }, embeddingStep()] };

test("라우터 첫 단계가 LLM 이면 임베딩만의 점검은 판정 불가(undecided llm-required): 선택하지 않고 지표 분모에서 뺀다", async () => {
  const { deps } = fakeDeps();
  const result = await runEmbeddingCheck(deps, { draft: draftOf(), queries }, portsOf(deps, llmFirst));
  assert.equal(result.undecided, "llm-required");
  assert.ok(result.rows.every((row) => row.undecided === "llm-required" && row.selected === false && row.correct === false && row.selectedOthers.length === 0));
  assert.deepEqual([result.metrics.all.queries, result.metrics.all.undecided, result.metrics.all.positiveSelectRate, result.metrics.all.stolen], [0, queries.length, null, []]);
  // 판정할 수 있는 라우터면 undecided 가 없다.
  const decided = await runEmbeddingCheck(deps, { draft: draftOf(), queries }, portsOf(deps, { steps: [embeddingStep()] }));
  assert.equal(decided.undecided, undefined);
  assert.equal(decided.metrics.all.undecided, undefined);
  assert.equal(decided.metrics.all.queries, queries.length);
});

test("질의 분해: 실제 selectForQuery(통째 + 하위 질문 part topK 합집합)와 선택 · 다른 선택이 같고 하위 질문 판정이 깔때기에 남는다", async () => {
  const split: RouterConfig = { ...defaultRouterConfig(), split: { ...defaultRouterConfig().split, method: "heuristic", minChars: 2, partTopK: 1 } };
  const stages: StageConfig[] = [
    { steps: [embeddingStep({ topK: 1, minScore: 0.1, margin: 1 })] },
    { steps: [embeddingStep({ topK: 2, minScore: 0.4, margin: 0.2 })] },
    // 하위 질문에는 parts 단계만: 둘째 임베딩 단계는 통째 질의에만 쓴다.
    { steps: [embeddingStep({ topK: 3, minScore: 0.2, margin: 1 }), embeddingStep({ topK: 1, minScore: 0.2, margin: 1, parts: false })] }
  ];
  const composite = ["오늘 날씨 기온은 어때? 요리 레시피도 알려줘.", "판례 해설해 줘. 주식 환율 전망은?", "날씨 소송 판례가 있나요? 여행 코드는 뭐야?"].map((text) => ({ ...queries[0], text }));
  let partsSeen = 0;
  let unionMattered = 0;
  for (const draft of [draftOf(), draftOf({ id: null, name: "새 요리", description: "요리 레시피", keywords: [] })]) {
    for (const stage of stages) {
      const { deps } = fakeDeps();
      const result = await runEmbeddingCheck(deps, { draft, queries: composite }, portsOf(deps, stage, split));
      const actual = fakeDeps();
      const selectors = createSelectors(actual.deps.pool, actual.deps.model, { config: async () => split, routing: async () => routingOf(stage) });
      const targetId = draft.id ?? -1;
      for (const [index, query] of composite.entries()) {
        const real = await selectForQuery(query.text, withDraft(saved, draft), { split: selectors.split, selectResearchers: selectors.selectResearchers });
        const row = result.rows[index];
        const realSelected = real.merged.selected.some((entry) => entry.id === targetId);
        assert.equal(row.selected, realSelected, `${query.text}: 선택 일치`);
        assert.deepEqual([...row.selectedOthers].sort(), real.merged.selected.filter((entry) => entry.id !== targetId).map((entry) => entry.name).sort(), `${query.text}: 다른 선택 일치`);
        assert.deepEqual(row.funnel.parts?.map((part) => part.asked), real.parts, `${query.text}: 하위 질문 기록`);
        real.asked.slice(1).forEach((entry, part) => assert.equal(row.funnel.parts?.[part]?.selected, entry.selection.selected.some((item) => item.id === targetId), `${entry.asked}: 하위 질문 선택`));
        partsSeen += real.parts.length;
        if (realSelected && !real.asked[0].selection.selected.some((entry) => entry.id === targetId)) unionMattered += 1;
      }
    }
  }
  assert.ok(partsSeen > 0, "하위 질문이 실제로 생겼다");
  assert.ok(unionMattered > 0, "통째 질의에서는 떨어지고 하위 질문으로 선택된 경우가 있다(합집합이 결과를 바꿈)");
});

test("LLM 질의 분해는 임베딩만의 점검에서 하지 않는다: 채팅 호출 없이 통째 질의만 판정하고 partsSkipped 를 남긴다", async () => {
  const { deps } = fakeDeps();
  let chats = 0;
  (deps.model as unknown as { chat: () => Promise<string> }).chat = async () => {
    chats += 1;
    return "[]";
  };
  const llmSplit: RouterConfig = { ...defaultRouterConfig(), split: { ...defaultRouterConfig().split, method: "llm" } };
  const result = await runEmbeddingCheck(deps, { draft: draftOf(), queries: [{ ...queries[0], text: "오늘 날씨 기온은 어때? 요리 레시피도 알려줘." }] }, portsOf(deps, { steps: [embeddingStep()] }, llmSplit));
  assert.equal(chats, 0);
  assert.equal(result.rows[0].funnel.partsSkipped, "llm-split");
  assert.equal(result.rows[0].funnel.parts, undefined);
});
