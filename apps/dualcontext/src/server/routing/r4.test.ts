// R4(라우터 자체 변경) 옵션: 끄면(생략 · 명시적 false/combined) 라우팅 결과가 기존과 같고, 켜면 그 옵션만 효과가 있다.
import assert from "node:assert/strict";
import test from "node:test";
import type { Researcher, ResearcherRoutingProfile, RouterStep, StageConfig } from "dualcontext_domain/common";
import { rankByEmbedding, selectByEmbedding } from "dualcontext_domain/server";
import type { ModelClient } from "../model/index.js";
import { defaultRouterConfig } from "./config/index.js";
import { stageSchema } from "./config/schema.js";
import { createSelectors } from "./index.js";
import { rankWithExamples } from "./steps/embedding/examples.js";

const researcher = (id: number, name: string, description: string, routing: ResearcherRoutingProfile | null = null): Researcher => ({
  id, name, description, keywords: [], enabled: true, type: "folder", config: {}, procedureIds: [], defaultProcedureId: null, groupId: 1, router: null, routing
});

/** 글 → 2차원 벡터: 「날씨」 · 「법」 · 「요리」 축의 결정적 섞음. */
const vectorOf = (text: string): number[] => {
  const axis = [text.includes("날씨") ? 1 : 0, text.includes("법") ? 1 : 0, text.includes("요리") ? 1 : 0];
  return axis.every((value) => value === 0) ? [0.1, 0.1, 0.1] : axis;
};

function setup(stage: StageConfig, answer = "[]") {
  const prompts: string[] = [];
  const embedded: string[] = [];
  const pool = { query: async () => ({ rows: [] }) };
  const model = {
    settings: async () => ({ embedding: { model: "fake", baseUrl: "", apiKey: "" }, chat: { model: "fake", baseUrl: "", apiKey: "" } }),
    embed: async (texts: string[]) => {
      embedded.push(...texts);
      return texts.map(vectorOf);
    },
    chat: async (prompt: string) => {
      prompts.push(prompt);
      return answer;
    }
  } as unknown as ModelClient;
  const routing = { groups: [{ id: 1, name: "전역", description: "", routerId: 1, procedureRouterId: null }], routers: [{ id: 1, name: "전역 라우터", stage }] };
  // R4 글 벡터도 같은 가짜 모델로(프로세스 공용 캐시를 쓰지 않는다).
  const selectors = createSelectors(pool as never, model, { config: async () => defaultRouterConfig(), routing: async () => routing, textVectors: async (texts) => texts.map(vectorOf) });
  return { selectors, prompts, embedded };
}

const embeddingStep = (extra: Partial<Extract<RouterStep, { type: "embedding" }>> = {}): RouterStep => ({ type: "embedding", topK: 2, minScore: 0.3, margin: 0.5, parts: true, onError: "none", ...extra });
const llmStep = (extra: Partial<Extract<RouterStep, { type: "llm" }>> = {}): RouterStep => ({ type: "llm", topK: 2, prompt: "{{query}}\n{{candidates}}", showScores: true, allowNone: true, parts: false, onError: "skip", ...extra });

const profiles: ResearcherRoutingProfile = { embeddingText: "요리 레시피", scope: "판례만", exclude: "법령 원문", examples: ["요리 질문", "날씨 질문"] };
const plain = () => [researcher(1, "기상", "날씨 관측"), researcher(2, "법률", "법 판례"), researcher(3, "기타", "잡다한 것")];
const withProfiles = () => plain().map((entry) => ({ ...entry, routing: profiles }));

test("옵션을 생략한 단계: 프로필이 있어도 선택 · 점수 · LLM 프롬프트가 프로필 없는 경우와 같다", async () => {
  for (const query of ["오늘 날씨", "요리 질문", "법 판례 해석", "아무 말"]) {
    const stage = { steps: [embeddingStep(), llmStep()] };
    const a = setup(stage, "[1, 2]");
    const b = setup(stage, "[1, 2]");
    const without = await a.selectors.selectResearchers(query, plain());
    const withIt = await b.selectors.selectResearchers(query, withProfiles());
    assert.deepEqual(withIt.selected.map((entry) => entry.id), without.selected.map((entry) => entry.id), query);
    assert.deepEqual(withIt.scores, without.scores, query);
    assert.deepEqual(b.prompts, a.prompts, `${query}: 후보 줄에 범위 · 제외가 붙지 않는다`);
    assert.deepEqual(b.embedded, a.embedded, `${query}: 예시 · embeddingText 를 임베딩하지 않는다`);
  }
});

test("명시적으로 끈 옵션(text combined · examples false · scope false)은 생략과 같다", async () => {
  const off = { steps: [embeddingStep({ text: "combined", examples: false }), llmStep({ scope: false })] };
  const omitted = { steps: [embeddingStep(), llmStep()] };
  for (const query of ["오늘 날씨", "요리 질문"]) {
    const a = setup(omitted, "[1]");
    const b = setup(off, "[1]");
    const left = await a.selectors.selectResearchers(query, withProfiles());
    const right = await b.selectors.selectResearchers(query, withProfiles());
    assert.deepEqual(right.scores, left.scores);
    assert.deepEqual(b.prompts, a.prompts);
  }
});

test("옵션 없는 옛 단계는 스키마를 지나도 R4 필드가 생기지 않는다(저장된 설정 호환)", () => {
  const parsed = stageSchema.parse({ steps: [embeddingStep(), llmStep()] });
  assert.equal("text" in parsed.steps[0], false);
  assert.equal("examples" in parsed.steps[0], false);
  assert.equal("scope" in parsed.steps[1], false);
  const on = stageSchema.parse({ steps: [embeddingStep({ text: "embedding-text", examples: true }), llmStep({ scope: true })] });
  assert.deepEqual([on.steps[0].type === "embedding" && on.steps[0].text, on.steps[0].type === "embedding" && on.steps[0].examples, on.steps[1].type === "llm" && on.steps[1].scope], ["embedding-text", true, true]);
});

test("examples 를 켜면 점수 = max(설명 벡터, 예시 벡터)", async () => {
  const { selectors } = setup({ steps: [embeddingStep({ examples: true, minScore: 0.9, margin: 1 })] });
  const cook = researcher(3, "기타", "잡다한 것", { examples: ["요리 질문"] });
  const result = await selectors.selectResearchers("요리 질문", [researcher(1, "기상", "날씨 관측"), cook]);
  assert.deepEqual(result.selected.map((entry) => entry.id), [3], "예시 질의와 같은 방향이라 1.0");
  const off = await setup({ steps: [embeddingStep({ minScore: 0.9, margin: 1 })] }).selectors.selectResearchers("요리 질문", [researcher(1, "기상", "날씨 관측"), cook]);
  assert.deepEqual(off.selected, [], "끄면 설명만으로는 기준 미달");
});

test("text embedding-text 를 켜면 embeddingText 가 있는 조사원만 그 글로 잰다", async () => {
  const { selectors } = setup({ steps: [embeddingStep({ text: "embedding-text", minScore: 0.9, margin: 1 })] });
  const result = await selectors.selectResearchers("요리 질문", [researcher(1, "기상", "날씨 관측"), researcher(3, "기타", "잡다한 것", { embeddingText: "요리 레시피" })]);
  assert.deepEqual(result.selected.map((entry) => entry.id), [3]);
});

test("scope 를 켜면 LLM 후보 줄에 범위 · 제외가 붙는다(값이 있는 조사원만)", async () => {
  const { selectors, prompts } = setup({ steps: [llmStep({ scope: true, showScores: false })] }, "[2]");
  await selectors.selectResearchers("법 질문", [researcher(1, "기상", "날씨 관측"), researcher(2, "법률", "법 판례", { scope: "판례만", exclude: "법령 원문" })]);
  assert.ok(prompts[0].includes("id=2 | 법률 | 법 판례 | 범위: 판례만 | 제외: 법령 원문"));
  assert.ok(prompts[0].includes("id=1 | 기상 | 날씨 관측\n") || prompts[0].endsWith("id=1 | 기상 | 날씨 관측"), "프로필 없는 조사원 줄은 그대로");
});

test("예시가 모두 비면 rankWithExamples 는 rankByEmbedding 과 같은 순위 · 점수", () => {
  const query = [0.3, 0.7, 0.1];
  const items = [[1, 0, 0], [0, 1, 0], [0.5, 0.5, 0], [1, 2]].map((vector, index) => ({ item: index, vector }));
  assert.deepEqual(rankWithExamples(query, items.map((entry) => ({ ...entry, examples: [] }))), rankByEmbedding(query, items));
  const rule = { topK: 2, minScore: 0.2, margin: 0.3 };
  assert.deepEqual(selectByEmbedding(rankWithExamples(query, items.map((entry) => ({ ...entry, examples: [] }))), rule), selectByEmbedding(rankByEmbedding(query, items), rule));
});
