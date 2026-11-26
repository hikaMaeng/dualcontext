import assert from "node:assert/strict";
import test from "node:test";
import type { Procedure, Researcher, ResearcherGroup, RouterInstance, StageConfig } from "dualcontext_domain/common";
import type { ModelClient } from "../model/index.js";
import { defaultRouterConfig } from "./config/index.js";
import type { Routing } from "./groups/index.js";
import { individualPrompt } from "./config/prompts.js";
import { createSelectors } from "./index.js";
import { createLedger } from "../tokens/ledger/index.js";
import { usageScope, withUsage } from "../tokens/scope/index.js";

const researcher = (id: number, name: string, description: string, router: Researcher["router"] = null, groupId = 1): Researcher => ({
  id, name, description, keywords: [], enabled: true, type: "folder", config: {}, procedureIds: [], defaultProcedureId: null, groupId, router
});

const group = (id: number, name: string, routerId: number): ResearcherGroup => ({ id, name, description: "", routerId, procedureRouterId: null });
const instance = (id: number, name: string, stage: StageConfig): RouterInstance => ({ id, name, stage });

/** 글에 「날씨」가 있으면 [1,0], 아니면 [0,1]. 코사인은 같은 방향이면 1, 직교면 0 이다. */
const vectorOf = (text: string) => (text.includes("날씨") ? [1, 0] : [0, 1]);

/** 그룹 1(전역)이 라우터 1(stage)을 쓰는 기본 구성. extra 로 그룹·라우터를 더한다. */
function routingOf(stage: StageConfig, extra: { groups?: ResearcherGroup[]; routers?: RouterInstance[] } = {}): Routing {
  return { groups: [group(1, "전역", 1), ...(extra.groups ?? [])], routers: [instance(1, "전역 라우터", stage), ...(extra.routers ?? [])] };
}

function setup(routing: Routing, answer: (prompt: string) => string = () => "[]") {
  const prompts: string[] = [];
  const pool = { query: async () => ({ rows: [] }) };
  const model = {
    settings: async () => ({ embedding: { model: "fake", baseUrl: "", apiKey: "" }, chat: { model: "fake", baseUrl: "", apiKey: "" } }),
    embed: async (texts: string[]) => texts.map(vectorOf),
    chat: async (prompt: string) => {
      prompts.push(prompt);
      return answer(prompt);
    }
  } as unknown as ModelClient;
  return { selectors: createSelectors(pool as never, model, { config: async () => defaultRouterConfig(), routing: async () => routing }), prompts };
}

const globalStage = (): StageConfig => ({ steps: [{ type: "embedding", topK: 5, minScore: 0.5, margin: 1, parts: true, onError: "none" }] });
const globalRouting = () => routingOf(globalStage());

test("개별 라우터가 있는 조사원은 전역 카탈로그에서 빠지고, 통과하면 전역 선택과 합쳐진다", async () => {
  const stage = globalStage();
  stage.steps.push({ type: "llm", topK: 3, prompt: "{{candidates}}", showScores: false, allowNone: true, parts: false, onError: "skip" });
  const web = researcher(7, "웹", "날씨 가격", { steps: [{ type: "embedding", topK: 1, minScore: 0.9, margin: 1, parts: true, onError: "none" }] });
  const { selectors, prompts } = setup(routingOf(stage), () => "[1]");
  const result = await selectors.selectResearchers("오늘 날씨", [researcher(1, "기상 자료", "날씨 관측"), researcher(2, "법률", "판례"), web]);
  assert.deepEqual(result.selected.map((r) => r.name), ["기상 자료", "웹"], "전역 선택 뒤에 개별 통과가 붙는다");
  assert.ok(prompts.length > 0 && prompts.every((p) => !p.includes("웹")), "전역 LLM 후보에 개별 조사원이 없다");
  assert.deepEqual(result.individual?.map((entry) => [entry.researcher, entry.selected]), [["웹", true]]);
  assert.ok(result.scores?.some((entry) => entry.id === 7 && entry.selected), "개별 임베딩 점수가 점수표에 들어간다");
});

test("개별 라우터가 비우면 그 조사원만 제외되고 전역 선택은 그대로다", async () => {
  const web = researcher(7, "웹", "날씨", { steps: [{ type: "embedding", topK: 1, minScore: 0.9, margin: 1, parts: true, onError: "none" }] });
  const { selectors } = setup(globalRouting());
  const result = await selectors.selectResearchers("파이썬 정렬", [researcher(2, "코딩", "파이썬"), web]);
  assert.deepEqual(result.selected.map((r) => r.name), ["코딩"]);
  assert.deepEqual(result.individual?.map((entry) => [entry.researcher, entry.selected]), [["웹", false]]);
});

test("개별 LLM 단계는 그 조사원 하나만 후보로 받고 [id] 이면 포함, [] 이면 제외한다", async () => {
  const web = researcher(7, "웹", "최신 정보", { steps: [{ type: "llm", topK: 1, prompt: individualPrompt, showScores: false, allowNone: true, parts: false, onError: "none" }] });
  const others = [researcher(1, "기상 자료", "날씨"), researcher(2, "법률", "판례")];
  const yes = setup(globalRouting(), () => "[7]");
  const included = await yes.selectors.selectResearchers("지금 환율", [...others, web]);
  assert.ok(included.selected.some((r) => r.id === 7));
  assert.equal(yes.prompts.length, 1, "전역은 임베딩뿐이라 LLM 호출은 개별 판정 한 번");
  assert.ok(yes.prompts[0].includes("id=7") && !yes.prompts[0].includes("id=1"), "후보는 이 조사원 하나");
  const no = setup(globalRouting(), () => "[]");
  assert.ok(!(await no.selectors.selectResearchers("지금 환율", [...others, web])).selected.some((r) => r.id === 7));
});

test("개별 판정이 실패하면 단계의 onError 대로 처리하고 기록에 남긴다", async () => {
  const llmRouter = (onError: "skip" | "none") => ({ steps: [{ type: "llm" as const, topK: 1, prompt: individualPrompt, showScores: false, allowNone: true, parts: false, onError }] });
  const failing = (onError: "skip" | "none") => setup(globalRouting(), () => { throw new Error("busy"); }).selectors.selectResearchers("질의", [researcher(7, "웹", "x", llmRouter(onError))]);
  const open = await failing("skip");
  assert.equal(open.selected.length, 1, "skip 은 실패해도 포함(열림)");
  assert.match(open.individual?.[0].mode ?? "", /failed/);
  assert.equal((await failing("none")).selected.length, 0, "none 은 실패하면 제외(닫힘)");
});

test("하위 질문에서는 parts 가 켜진 개별 단계만 돈다", async () => {
  const web = researcher(7, "웹", "날씨", { steps: [{ type: "llm", topK: 1, prompt: individualPrompt, showScores: false, allowNone: true, parts: false, onError: "none" }] });
  const { selectors, prompts } = setup(globalRouting(), () => "[7]");
  const part = await selectors.selectResearchers("날씨", [web], { part: true });
  assert.equal(prompts.length, 0);
  assert.equal(part.selected.length, 0);
});

const keywordStage = (): StageConfig => ({ steps: [{ type: "keyword", topK: 3, parts: true, onError: "none" }] });

test("그룹은 자기 라우터로 자기 소속 조사원들 안에서만 고르고, 그룹 사이는 경쟁하지 않는다", async () => {
  // 전역은 임베딩(날씨), 코드 그룹은 키워드 라우터. 코드 그룹 조사원은 전역 후보 목록에 없다.
  const routing = routingOf(globalStage(), { groups: [group(2, "코드", 2)], routers: [instance(2, "코드 라우터", keywordStage())] });
  const code = { ...researcher(8, "저장소", "날씨 서비스 코드", null, 2), keywords: ["서비스"] };
  const { selectors } = setup(routing);
  const result = await selectors.selectResearchers("날씨 서비스 구조", [researcher(1, "기상 자료", "날씨 관측"), code]);
  assert.deepEqual(result.selected.map((r) => r.name), ["기상 자료", "저장소"], "전역은 임베딩, 코드 그룹은 키워드로 각각 고른다");
  assert.deepEqual(result.groups?.map((entry) => [entry.group, entry.router, entry.selected]), [["전역", "전역 라우터", ["기상 자료"]], ["코드", "코드 라우터", ["저장소"]]]);
});

test("임베딩이 가깝더라도 코드 그룹의 라우터가 거르면 선택되지 않는다(임베딩 유사도만으로 고르지 않는다)", async () => {
  const routing = routingOf(globalStage(), { groups: [group(2, "코드", 2)], routers: [instance(2, "코드 라우터", keywordStage())] });
  // 글은 「날씨」를 담아 임베딩은 가깝지만 키워드가 질의에 없다.
  const code = { ...researcher(8, "저장소", "날씨 서비스 코드", null, 2), keywords: ["결제"] };
  const result = await setup(routing).selectors.selectResearchers("오늘 날씨", [code]);
  assert.deepEqual(result.selected, []);
  assert.deepEqual(result.groups?.map((entry) => [entry.group, entry.selected]), [["전역", []], ["코드", []]]);
});

test("개별 라우터는 그룹과 상관없이 그 조사원 하나만 판정하고 그룹 선택에서 빠진다", async () => {
  const routing = routingOf(globalStage(), { groups: [group(2, "코드", 2)], routers: [instance(2, "코드 라우터", keywordStage())] });
  const own = researcher(8, "저장소", "날씨", { steps: [{ type: "embedding", topK: 1, minScore: 0.9, margin: 1, parts: true, onError: "none" }] }, 2);
  const result = await setup(routing).selectors.selectResearchers("오늘 날씨", [own]);
  assert.deepEqual(result.selected.map((r) => r.name), ["저장소"]);
  assert.equal(result.groups?.find((entry) => entry.groupId === 2), undefined, "소속 조사원이 개별 라우터뿐인 그룹은 기록에 나오지 않는다");
});

test("그룹의 라우터를 찾을 수 없거나 그룹이 하나도 없으면 조용히 비우지 않고 던진다", async () => {
  const dangling: Routing = { groups: [group(1, "전역", 9)], routers: [] };
  await assert.rejects(() => setup(dangling).selectors.selectResearchers("질의", [researcher(1, "a", "b")]), /has no router/);
  await assert.rejects(() => setup({ groups: [], routers: [] }).selectors.selectResearchers("질의", [researcher(1, "a", "b")]), /no researcher groups/);
});

const procedure = (id: number, name: string): Procedure => ({ id, name, appliesWhen: [name], steps: [], impacts: [], outputFormat: "", enabled: true });

test("프로시저 선택: 그룹에 프로시저 라우터가 있으면 그 단계로, 없으면 공통 설정의 단계로 고른다", async () => {
  const llm: StageConfig = { steps: [{ type: "llm", topK: 1, prompt: "{{candidates}}", showScores: false, allowNone: true, parts: false, onError: "none" }] };
  const routing = routingOf(globalStage(), { groups: [{ ...group(2, "코드", 1), procedureRouterId: 2 }], routers: [instance(2, "코드 프로시저 LLM", llm)] });
  const candidates = [procedure(10, "버그 분석"), procedure(11, "리팩터링")];
  const code = researcher(8, "저장소", "코드", null, 2);
  const withLlm = setup(routing, () => "[11]");
  const picked = await withLlm.selectors.selectProcedures("구조 개선", code, candidates);
  assert.deepEqual(picked.selected.map((p) => p.name), ["리팩터링"], "그룹 라우터(LLM)가 골랐다");
  assert.equal(withLlm.prompts.length, 1);
  // 전역 그룹의 조사원은 공통 설정(임베딩 상위 1개)을 쓰므로 LLM 을 부르지 않는다.
  const common = setup(routing, () => "[11]");
  await common.selectors.selectProcedures("구조 개선", researcher(1, "문서", "x"), candidates);
  assert.equal(common.prompts.length, 0);
});

test("계측: 라우터 갈래의 채팅 호출에는 갈래 이름이 붙고, 판정마다 본 후보 수와 고른 수가 장부에 남는다", async () => {
  const llm: StageConfig = { steps: [{ type: "llm", topK: 3, prompt: "{{candidates}}", showScores: false, allowNone: true, parts: false, onError: "none" }] };
  const routing = routingOf(llm, { groups: [group(2, "코드", 2)], routers: [instance(2, "코드 라우터", llm)] });
  const solo = researcher(7, "웹", "최신 정보", llm);
  const seen: (string | undefined)[] = [];
  const { selectors } = setup(routing, (prompt) => {
    seen.push(usageScope().router);
    return prompt.includes("id=1 ") ? "[1]" : "[]";
  });
  const ledger = createLedger();
  await withUsage({ ledger, node: "item:i1" }, () => selectors.selectResearchers("질의", [researcher(1, "문서", "설명"), researcher(8, "저장소", "코드", null, 2), researcher(9, "저장소2", "코드", null, 2), solo]));
  assert.deepEqual([...seen].sort(), ["웹", "전역", "코드"].sort());
  assert.deepEqual([...(ledger.snapshot().routes ?? [])].sort((a, b) => b.candidates - a.candidates || a.router.localeCompare(b.router)), [
    { node: "item:i1", router: "코드", candidates: 2, selected: 0 },
    { node: "item:i1", router: "웹", candidates: 1, selected: 0 },
    { node: "item:i1", router: "전역", candidates: 1, selected: 1 }
  ]);
});
