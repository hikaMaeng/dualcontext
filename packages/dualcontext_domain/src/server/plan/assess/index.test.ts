import assert from "node:assert/strict";
import test from "node:test";
import { RunAborted, type ContextPlanConfig } from "../../../common/index.js";
import { augmentQuery } from "../../augment/index.js";
import { quotableText, writeContext } from "../../write/index.js";
import { planContext, type FactClaim, type PlanPorts } from "../index.js";
import { gapsOf, judgeFacts } from "./index.js";

const source = [{ name: "B", context: "# 참고 자료\n\n질의: 장비 A 는 자동 복구를 지원하는가\n\n## 조사원: r\n\n[R1-1] 제목\n장비 A 의 보증 기간은 3년이며 연장할 수 있다.\n\n## 찾지 못한 것\n\n- s: 장비 A 의 가격 자료를 찾지 못했다." }];
const claim = (over: Partial<FactClaim> = {}): FactClaim => ({ fact: "보증 기간", source: 0, quote: "장비 A 의 보증 기간은 3년이며", volatile: false, ...over });

test("모든 사실의 인용이 있으면 skip, source 는 사전 아이템 id", () => {
  const result = judgeFacts([claim()], source, ["i2"]);
  assert.equal(result.decision, "skip");
  assert.deepEqual([result.reason, result.facts[0].source, result.facts[0].quoted], ["covered", "i2", true]);
});

test("발췌의 <b> 태그는 대조에서 무시한다(폴더 조사원)", () => {
  const tagged = [{ name: "B", context: "<b>장비</b> 의 <b>보증</b> 기간은 3 년이며 연장할 수 있다." }];
  assert.equal(judgeFacts([claim({ quote: "장비 의 보증 기간은 3 년이며" })], tagged, ["i2"]).decision, "skip");
});

test("확인되지 않는 입력은 조사한다", () => {
  const cases: Partial<FactClaim>[] = [
    { quote: null, source: null },
    { quote: "원문에 없는 문장을 지어냈다" },
    { quote: "3년이며" },
    { source: 3 },
    { volatile: true },
    { quote: "장비 A 는 자동 복구를 지원하는가" },
    { quote: "장비 A 의 가격 자료를 찾지 못했다." },
    { fact: "가".repeat(201) }
  ];
  for (const over of cases) assert.equal(judgeFacts([claim(), claim(over)], source, ["i2"]).reason, "gaps", JSON.stringify(over));
  assert.equal(judgeFacts([], source, ["i2"]).reason, "no-facts");
  assert.equal(judgeFacts(Array.from({ length: 13 }, () => claim()), source, ["i2"]).reason, "too-many-facts");
});

test("빈틈 문장은 확인되지 않은 사실만, 합계 상한 안", () => {
  assert.deepEqual(gapsOf(judgeFacts([claim(), claim({ fact: "가격", quote: null, source: null })], source, ["i2"])), ["가격"]);
  const long = judgeFacts(Array.from({ length: 5 }, () => claim({ fact: "나".repeat(190), quote: null })), source, ["i2"]);
  assert.equal(gapsOf(long).length, 3);
});

test("quotableText: 템플릿 라이터 글에서 틀을 빼고 자료 본문은 남긴다", () => {
  const researcher = { id: 1, name: "r", description: "d", keywords: [], type: "pgvector", config: {}, enabled: true } as never;
  const text = writeContext("질의문 그대로", [{ researcher, materials: [{ title: "t", text: "본문 문장이다 열두 글자 이상" }], procedure: { id: 1, name: "절차이름", steps: ["단계"], impacts: [], outputFormat: "" } as never }]);
  const quotable = quotableText(text);
  assert.match(quotable, /본문 문장이다/);
  assert.doesNotMatch(quotable, /질의문 그대로|참고용이다|분석 관점|절차이름/);
});

const config = (gapCheck: ContextPlanConfig["gapCheck"], mode: ContextPlanConfig["mode"]): ContextPlanConfig => ({
  mode, maxLevels: 2, maxNeedsPerItem: 4, maxItems: 10, maxProvidedChars: 3000, dedupe: "name", gapCheck,
  reevaluate: { maxRounds: 1, passScore: 80, maxMissing: 0, maxNewItems: 2 },
  prompts: { analyze: "", prerequisites: "", dedupe: "", evaluate: "", assess: "", synthesize: "" }
});

/** A 는 B 를 필요로 한다. */
function fake(spec: { claims?: FactClaim[] | Error; synth?: string | Error; childContext?: string; missing?: string[] } = {}) {
  const log: string[] = [];
  let evaluations = 0;
  const ports: PlanPorts = {
    analyze: async () => [{ name: "A", description: "A 설명" }],
    prerequisites: async (_q, item) => (item.name === "A" ? [{ name: "B", description: "B 설명" }] : []),
    dedupe: async () => ({ groups: [], existing: {} }),
    prepare: (provided) => provided,
    build: async (_q, item, _provided, _ref, gaps) => {
      log.push(`build:${item.name}:${(gaps ?? []).join("|")}`);
      return { context: item.name === "B" ? (spec.childContext ?? "B 의 사실은 여기에 충분히 적혀 있다") : "조사한 A", pairs: [] };
    },
    assess: async (_q, item) => {
      log.push(`assess:${item.name}`);
      if (spec.claims instanceof Error) throw spec.claims;
      return spec.claims ?? [{ fact: "B 사실", source: 0, quote: "B 의 사실은 여기에 충분히", volatile: false }];
    },
    synthesize: async (_q, item) => {
      log.push(`synthesize:${item.name}`);
      if (spec.synth instanceof Error) throw spec.synth;
      return spec.synth ?? "합성한 A";
    },
    answer: async () => "답",
    evaluate: async () => {
      evaluations += 1;
      if (evaluations > 1) return { score: 100, reason: "", missing: [] };
      return { score: 10, reason: "", missing: (spec.missing ?? []).map((name) => ({ name, description: "예외 조건이 빠졌다" })) };
    }
  };
  return { ports, log };
}
const run = async (gapCheck: ContextPlanConfig["gapCheck"], spec: Parameters<typeof fake>[0] = {}, mode: ContextPlanConfig["mode"] = "decompose") => {
  const { ports, log } = fake(spec);
  const { trace } = await planContext("q", { config: config(gapCheck, mode), ports });
  return { log, trace, a: trace.items.find((item) => item.name === "A")!, b: trace.items.find((item) => item.name === "B")! };
};

test("on: 잎은 점검 없이 조사하고, 다 확인된 비잎은 조사 없이 작성한다", async () => {
  const { log, a, b, trace } = await run("on");
  assert.deepEqual(log, ["build:B:", "assess:A", "synthesize:A"]);
  assert.equal(b.assessment?.reason, "no-needs");
  assert.deepEqual([a.assessment?.outcome, a.context, a.pairs.length], ["synthesized", "합성한 A", 0]);
  assert.equal(trace.limits.gapCheck, "on");
});

test("on: 빈틈이 있으면 덧붙여 조사하고, 점검 · 작성 실패는 조사로 되돌아간다", async () => {
  const gaps = await run("on", { claims: [{ fact: "가격", source: null, quote: null, volatile: false }] });
  assert.deepEqual(gaps.log, ["build:B:", "assess:A", "build:A:가격"]);
  assert.equal(gaps.a.assessment?.outcome, "researched");
  const assess = await run("on", { claims: new Error("형식 오류") });
  assert.deepEqual([assess.a.assessment?.reason, assess.a.context], ["assess-failed", "조사한 A"]);
  for (const synth of [new Error("모델 실패"), "  "]) {
    const result = await run("on", { synth });
    assert.deepEqual([result.a.assessment?.reason, result.a.assessment?.outcome, result.a.context], ["synthesize-failed", "researched", "조사한 A"]);
  }
});

test("shadow 는 기록만 하고 이전과 같이 조사한다. off 는 점검하지 않는다", async () => {
  const shadow = await run("shadow");
  assert.deepEqual(shadow.log, ["build:B:", "assess:A", "build:A:"]);
  assert.deepEqual([shadow.a.assessment?.decision, shadow.a.assessment?.outcome], ["skip", "researched"]);
  const off = await run("off");
  assert.deepEqual(off.log, ["build:B:", "build:A:"]);
  assert.equal(off.a.assessment, undefined);
});

test("사전 아이템이 비면 점검 없이 조사한다", async () => {
  const { log, a } = await run("on", { childContext: " " });
  assert.deepEqual(log, ["build:B:", "build:A:"]);
  assert.equal(a.assessment?.reason, "need-unbuilt");
});

test("취소되면 다음 호출을 만들지 않는다", async () => {
  const { ports, log } = fake();
  const controller = new AbortController();
  const assess = ports.assess;
  ports.assess = async (...args) => {
    const claims = await assess(...args);
    controller.abort(new RunAborted("cancelled"));
    return claims;
  };
  await assert.rejects(planContext("q", { config: config("on", "decompose"), ports, signal: controller.signal }));
  assert.deepEqual(log, ["build:B:", "assess:A"]);
});

test("재평가가 생략한 아이템을 다시 요구하면 판정 없이 조사해 다시 만든다", async () => {
  const { log, a } = await run("on", { missing: ["A"] }, "reevaluate");
  assert.deepEqual(log, ["build:B:", "assess:A", "synthesize:A", "build:A:예외 조건이 빠졌다"]);
  assert.deepEqual([a.assessment?.reason, a.context], ["reinforced", "조사한 A"]);
});

test("augmentQuery search: 선택 · 수집은 search, 프로시저 선택과 라이터는 질의", async () => {
  const seen: string[] = [];
  const researcher = { id: 1, name: "r", description: "", keywords: [], type: "pgvector", config: {}, enabled: true } as never;
  await augmentQuery("질의", {
    split: async (text) => [text],
    listResearchers: async () => [researcher],
    selectResearchers: async (text, candidates) => { seen.push(`select:${text}`); return { mode: "keyword", selected: candidates }; },
    listProceduresOf: async () => [],
    collect: async (_r, text) => { seen.push(`collect:${text}`); return [{ title: "t", text: "m" }]; },
    selectProcedures: async (text) => { seen.push(`procedure:${text}`); return { mode: "keyword", selected: [] }; },
    writer: { mode: "batch", write: (text) => { seen.push(`write:${text}`); return "c"; } }
  }, undefined, { search: "질의 + 빈틈" });
  assert.deepEqual(seen, ["select:질의 + 빈틈", "collect:질의 + 빈틈", "procedure:질의", "write:질의"]);
});
