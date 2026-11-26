import assert from "node:assert/strict";
import test from "node:test";
import type { ContextPlanConfig, PlanEvaluation } from "../../common/index.js";
import { planContext, type PlanCallRef, type PlanPorts, type Provided } from "./index.js";
import { roundItemBudget } from "./reevaluate/index.js";

const config = (over: Partial<ContextPlanConfig> = {}, re: Partial<ContextPlanConfig["reevaluate"]> = {}): ContextPlanConfig => ({
  mode: "decompose",
  maxLevels: 4,
  maxNeedsPerItem: 4,
  maxItems: 40,
  maxProvidedChars: 4000,
  dedupe: "name",
  gapCheck: "off",
  prompts: { analyze: "", prerequisites: "", dedupe: "", evaluate: "", assess: "", synthesize: "" },
  ...over,
  reevaluate: { maxRounds: 2, passScore: 80, maxMissing: 0, maxNewItems: 3, ...re }
});

type Eval = Omit<PlanEvaluation, "pass">;
const evalOf = (score: number, missing: string[] = []): Eval => ({
  score, reason: "판단", missing: missing.map((name) => ({ name, description: `${name} 설명` }))
});

/** 기록하는 fake ports. build 컨텍스트는 `ctx:<이름>` 이다. */
function fake(spec: {
  analyze: string[] | Error;
  prereq?: Record<string, string[]>;
  failBuild?: string[];
  /** 이름 → 앞에서부터 이 횟수만큼 build 가 실패한다(재빌드 검증용). */
  failBuildTimes?: Record<string, number>;
  /** 이 이름들은 prerequisites 가 던진다. */
  failPrereq?: string[];
  emptyBuild?: string[];
  evaluations?: (Eval | Error)[];
  answerError?: boolean;
}) {
  const log = {
    events: [] as string[],
    provided: {} as Record<string, Provided[]>,
    prereqCalls: [] as string[],
    answers: [] as string[],
    builds: [] as string[],
    refs: {} as Record<string, PlanCallRef | undefined>
  };
  let evalIndex = 0;
  const ports: PlanPorts = {
    analyze: async () => {
      if (spec.analyze instanceof Error) throw spec.analyze;
      return spec.analyze.map((name) => ({ name, description: `${name} 설명` }));
    },
    prerequisites: async (_q, item) => {
      log.prereqCalls.push(item.name);
      if (spec.failPrereq?.includes(item.name)) throw new Error(`${item.name} 분석 실패`);
      return (spec.prereq?.[item.name] ?? []).map((name) => ({ name, description: `${name} 설명` }));
    },
    dedupe: async () => { throw new Error("name 모드"); },
    prepare: (provided) => provided,
    assess: async () => { throw new Error("gapCheck off"); },
    synthesize: async () => { throw new Error("gapCheck off"); },
    build: async (_q, item, provided, ref) => {
      log.refs[item.name] = ref;
      log.events.push(`start:${item.name}`);
      log.builds.push(item.name);
      log.provided[item.name] = provided;
      await new Promise((resolve) => setImmediate(resolve));
      log.events.push(`end:${item.name}`);
      if (spec.failBuild?.includes(item.name)) throw new Error(`${item.name} 실패`);
      if ((spec.failBuildTimes?.[item.name] ?? 0) > 0) {
        spec.failBuildTimes![item.name] -= 1;
        throw new Error(`${item.name} 일시 실패`);
      }
      if (spec.emptyBuild?.includes(item.name)) return { context: "", pairs: [] };
      return { context: `ctx:${item.name}`, pairs: [{ researcher: "r", procedure: null, materialCount: 1, procedureRouting: "keyword" }] };
    },
    answer: async (_q, context) => {
      if (spec.answerError) throw new Error("답변 실패");
      log.answers.push(context);
      return `답:${log.answers.length}`;
    },
    evaluate: async () => {
      const next = spec.evaluations?.[evalIndex++] ?? evalOf(100);
      if (next instanceof Error) throw next;
      return next;
    }
  };
  let t = 0;
  return { ports, log, now: () => (t += 1) };
}

test("1차만(의존 없음): 한 웨이브로 병렬 build, top 컨텍스트를 섹션으로 잇고 decompose 로 끝난다", async () => {
  const { ports, log, now } = fake({ analyze: ["환불 규정", "결제 수단", "환불규정"] });
  const { context, trace } = await planContext("q", { config: config(), ports, now });
  assert.equal(context, "## 환불 규정\n\nctx:환불 규정\n\n## 결제 수단\n\nctx:결제 수단");
  assert.equal(trace.stop, "mode-decompose");
  assert.equal(trace.mode, "decompose");
  assert.deepEqual(trace.waves, [["i1", "i2"]]);
  assert.deepEqual(trace.levels, [{ level: 2, analyzed: 2, candidates: 0, created: 0, linked: 0 }]);
  assert.deepEqual(trace.rounds, []);
  assert.deepEqual(log.events, ["start:환불 규정", "start:결제 수단", "end:환불 규정", "end:결제 수단"]);
  assert.equal(trace.items[0].status, "built");
  assert.equal(trace.items[0].pairs.length, 1);
  assert.equal(typeof trace.items[0].ms, "number");
  assert.deepEqual(trace.limits, {
    maxLevels: 4, maxNeedsPerItem: 4, maxItems: 40, maxProvidedChars: 4000, dedupe: "name", gapCheck: "off",
    reevaluate: { maxRounds: 2, passScore: 80, maxMissing: 0, maxNewItems: 3 }
  });
  assert.equal(typeof trace.ms, "number");
});

test("3단계 의존: 종단점부터 만들고 사전 컨텍스트를 provided 로 정확히 건넨다", async () => {
  const { ports, log, now } = fake({ analyze: ["환불 처리"], prereq: { "환불 처리": ["환불 규정", "주문 상태"], "환불 규정": ["약관"] } });
  const { context, trace } = await planContext("q", { config: config(), ports, now });
  assert.deepEqual(trace.items.map((i) => [i.id, i.name, i.level, i.needs]), [
    ["i1", "환불 처리", 1, ["i2", "i3"]], ["i2", "환불 규정", 2, ["i4"]], ["i3", "주문 상태", 2, []], ["i4", "약관", 3, []]
  ]);
  assert.deepEqual(trace.waves, [["i3", "i4"], ["i2"], ["i1"]]);
  assert.deepEqual(log.provided["약관"], []);
  assert.deepEqual(log.provided["환불 규정"], [{ name: "약관", context: "ctx:약관" }]);
  assert.deepEqual(log.provided["환불 처리"], [{ name: "환불 규정", context: "ctx:환불 규정" }, { name: "주문 상태", context: "ctx:주문 상태" }]);
  assert.equal(context, "## 환불 처리\n\nctx:환불 처리", "사전 아이템은 최종 컨텍스트에 싣지 않는다");
});

test("공유 사전 아이템은 한 번만 만들고, 웨이브는 앞 웨이브가 모두 끝난 뒤 병렬로 시작한다", async () => {
  const { ports, log, now } = fake({ analyze: ["환불", "교환"], prereq: { 환불: ["고객 등급"], 교환: ["고객-등급"] } });
  const { trace } = await planContext("q", { config: config(), ports, now });
  assert.equal(trace.items.length, 3);
  assert.deepEqual(trace.waves, [["i3"], ["i1", "i2"]]);
  assert.deepEqual(log.builds.filter((n) => n === "고객 등급"), ["고객 등급"]);
  assert.deepEqual(log.events, ["start:고객 등급", "end:고객 등급", "start:환불", "start:교환", "end:환불", "end:교환"]);
  assert.deepEqual(log.provided["교환"], [{ name: "고객 등급", context: "ctx:고객 등급" }]);
});

test("순환이 되는 의존은 걸지 않는다", async () => {
  const { ports, now } = fake({ analyze: ["A", "B"], prereq: { A: ["B"], B: ["A"] } });
  const { trace } = await planContext("q", { config: config(), ports, now });
  assert.deepEqual(trace.items.map((i) => i.needs), [["i2"], []]);
  assert.deepEqual(trace.waves, [["i2"], ["i1"]]);
});

test("maxLevels=1 이면 의존성 분석을 부르지 않고, maxItems 는 1차 아이템에도 적용된다", async () => {
  const { ports, log, now } = fake({ analyze: ["a", "b", "c"], prereq: { a: ["x"] } });
  const { trace } = await planContext("q", { config: config({ maxLevels: 1, maxItems: 2 }), ports, now });
  assert.deepEqual(log.prereqCalls, []);
  assert.deepEqual(trace.items.map((i) => i.name), ["a", "b"]);
  assert.deepEqual(trace.levels, []);
});

test("build 실패는 그 아이템만 error 로 남고, 의존하는 쪽은 그 컨텍스트 없이 진행한다", async () => {
  const { ports, log, now } = fake({ analyze: ["a", "b"], prereq: { a: ["p", "q"] }, failBuild: ["p", "b"], emptyBuild: ["q"] });
  const { context, trace } = await planContext("q", { config: config(), ports, now });
  const byName = Object.fromEntries(trace.items.map((i) => [i.name, i]));
  assert.equal(byName.p.status, "error");
  assert.equal(byName.p.error, "p 실패");
  assert.equal(byName.q.status, "empty");
  assert.equal(byName.b.status, "error");
  assert.deepEqual(log.provided.a, []);
  assert.equal(context, "## a\n\nctx:a");
});

test("아이템이 하나도 없으면 no-items 와 빈 컨텍스트, analyze 실패는 그대로 던진다", async () => {
  const none = fake({ analyze: [] });
  const { context, trace } = await planContext("q", { config: config(), ports: none.ports, now: none.now });
  assert.equal(context, "");
  assert.equal(trace.stop, "no-items");
  assert.deepEqual(none.log.builds, []);
  const broken = fake({ analyze: new Error("분석 실패") });
  await assert.rejects(planContext("q", { config: config(), ports: broken.ports }), /분석 실패/);
  await assert.rejects(planContext("q", { config: config({ mode: "classic" }), ports: none.ports }), /classic/);
});

test("reevaluate: 첫 답변이 통과하면 passed", async () => {
  const { ports, log, now } = fake({ analyze: ["a"], evaluations: [evalOf(90)] });
  const { trace } = await planContext("q", { config: config({ mode: "reevaluate" }), ports, now });
  assert.equal(trace.stop, "passed");
  assert.equal(trace.answer, "답:1");
  assert.equal(trace.rounds.length, 1);
  assert.equal(trace.rounds[0].evaluation?.pass, true);
  assert.equal(trace.rounds[0].contextChars, "## a\n\nctx:a".length);
  assert.deepEqual(log.answers, ["## a\n\nctx:a"]);
});

test("reevaluate: 부족 컨텍스트를 보강해 새 것만 build 하고(기존 재사용, provided 전달), 다시 평가해 통과", async () => {
  const { ports, log, now } = fake({
    analyze: ["a"],
    prereq: { a: ["p"], m: ["p", "n"] },
    // 점수는 넘지만 부족 개수가 maxMissing(0) 을 넘어 불통과.
    evaluations: [evalOf(95, ["m"]), evalOf(90)]
  });
  const { context, trace } = await planContext("q", { config: config({ mode: "reevaluate" }), ports, now });
  assert.equal(trace.stop, "passed");
  assert.equal(trace.rounds.length, 2);
  assert.equal(trace.rounds[0].evaluation?.pass, false);
  const m = trace.items.find((i) => i.name === "m");
  assert.ok(m);
  assert.equal(m.top, true);
  assert.equal(m.round, 1);
  assert.equal(m.level, 1);
  assert.deepEqual(m.needs.map((id) => trace.items.find((i) => i.id === id)?.name), ["p", "n"]);
  assert.deepEqual(trace.rounds[0].addedItemIds, [m.id, "i4"]);
  assert.deepEqual(log.builds, ["p", "a", "n", "m"], "기존 a · p 는 다시 만들지 않는다");
  assert.deepEqual(log.provided.m, [{ name: "p", context: "ctx:p" }, { name: "n", context: "ctx:n" }]);
  assert.deepEqual(trace.waves, [["i2"], ["i1"], ["i4"], ["i3"]]);
  assert.deepEqual(trace.levels.map((l) => l.level), [2, 3, 2, 3]);
  assert.equal(context, "## a\n\nctx:a\n\n## m\n\nctx:m");
  assert.ok(trace.rounds[1].contextChars > trace.rounds[0].contextChars);
  assert.equal(trace.answer, "답:2");
});

test("reevaluate: 기존 사전 아이템이 부족 항목과 같으면 재생성 없이 top 으로 승격한다", async () => {
  const { ports, log, now } = fake({ analyze: ["a"], prereq: { a: ["p"] }, evaluations: [evalOf(10, ["P"]), evalOf(90)] });
  const { context, trace } = await planContext("q", { config: config({ mode: "reevaluate" }), ports, now });
  assert.equal(trace.stop, "passed");
  assert.deepEqual(log.builds, ["p", "a"]);
  assert.deepEqual(trace.rounds[0].addedItemIds, []);
  assert.equal(context, "## a\n\nctx:a\n\n## p\n\nctx:p");
});

test("reevaluate: maxRounds 에 닿으면 max-rounds", async () => {
  const { ports, now } = fake({ analyze: ["a"], evaluations: [evalOf(10, ["b"]), evalOf(10, ["c"]), evalOf(10, ["d"])] });
  const { trace } = await planContext("q", { config: config({ mode: "reevaluate" }, { maxRounds: 1 }), ports, now });
  assert.equal(trace.stop, "max-rounds");
  assert.equal(trace.rounds.length, 2);
  assert.deepEqual(trace.items.map((i) => i.name), ["a", "b"]);
});

test("reevaluate: 불통과인데 부족 항목이 없으면 no-missing", async () => {
  const { ports, now } = fake({ analyze: ["a"], evaluations: [evalOf(10)] });
  const { trace } = await planContext("q", { config: config({ mode: "reevaluate" }), ports, now });
  assert.equal(trace.stop, "no-missing");
});

test("reevaluate: 부족 항목이 모두 컨텍스트가 있는 기존 top 이면 no-new-items", async () => {
  const same = fake({ analyze: ["a"], evaluations: [evalOf(10, ["A"])] });
  const r1 = await planContext("q", { config: config({ mode: "reevaluate" }), ports: same.ports, now: same.now });
  assert.equal(r1.trace.stop, "no-new-items");
});

test("reevaluate: 최초 계획이 maxItems 를 꽉 채워도 보강은 별도 예산으로 새 아이템과 그 사전 아이템을 만든다", async () => {
  const { ports, log, now } = fake({ analyze: ["a", "b", "c"], prereq: { m: ["p"] }, evaluations: [evalOf(10, ["m", "n"]), evalOf(90)] });
  const { context, trace } = await planContext("q", { config: config({ mode: "reevaluate", maxItems: 2 }), ports, now });
  assert.equal(trace.stop, "passed");
  assert.deepEqual(trace.items.map((i) => `${i.name}:${i.round}:${i.top ? "T" : "-"}`), ["a:0:T", "b:0:T", "m:1:T", "n:1:T", "p:1:-"]);
  assert.deepEqual(trace.rounds[0].addedItemIds, ["i3", "i4", "i5"]);
  assert.deepEqual(log.builds, ["a", "b", "n", "p", "m"]);
  assert.match(context, /## m\n\nctx:m\n\n## n\n\nctx:n$/);
});

test("reevaluate: 라운드 예산(시작 아이템 수 + maxNewItems×(1+maxNeedsPerItem))을 넘는 후보는 버리고, 예산은 라운드마다 새로 잡는다", async () => {
  assert.equal(roundItemBudget(16, { maxNeedsPerItem: 4, reevaluate: { maxRounds: 2, passScore: 80, maxMissing: 0, maxNewItems: 3 } }), 31);
  const { ports, now } = fake({
    analyze: ["a"],
    prereq: { m: ["x"], x: ["y"], k: ["z"] },
    evaluations: [evalOf(10, ["m", "k"]), evalOf(10, ["k"]), evalOf(90)]
  });
  // 예산 = 시작 아이템 수 + 1×(1+1). 1라운드: 1+2=3 → m(새 top, maxNewItems=1 이라 k 는 버림), x 까지. y 는 예산 초과로 버림.
  // 2라운드: 3+2=5 → k, z.
  const { trace } = await planContext("q", { config: config({ mode: "reevaluate", maxItems: 1, maxNeedsPerItem: 1 }, { maxNewItems: 1 }), ports, now });
  assert.equal(trace.stop, "passed");
  assert.deepEqual(trace.items.map((i) => `${i.name}:${i.round}`), ["a:0", "m:1", "x:1", "k:2", "z:2"]);
  assert.deepEqual(trace.rounds.map((r) => r.addedItemIds), [["i2", "i3"], ["i4", "i5"], []]);
  assert.deepEqual(trace.levels.filter((l) => l.created === 0 && l.candidates > 0).map((l) => l.level), [3], "1라운드 3단계의 y 가 예산에 걸렸다");
});

test("reevaluate: 한 라운드 보강은 maxNewItems 까지", async () => {
  const { ports, now } = fake({ analyze: ["a"], evaluations: [evalOf(10, ["b", "c", "d"]), evalOf(90)] });
  const { trace } = await planContext("q", { config: config({ mode: "reevaluate" }, { maxNewItems: 2 }), ports, now });
  assert.deepEqual(trace.items.map((i) => i.name), ["a", "b", "c"]);
});

test("reevaluate: 평가 실패는 evaluationError 와 evaluation-failed, 답변 실패는 answer.error 와 answer-failed 로 멈춘다", async () => {
  const ev = fake({ analyze: ["a"], evaluations: [new Error("평가 오류")] });
  const r1 = await planContext("q", { config: config({ mode: "reevaluate" }), ports: ev.ports, now: ev.now });
  assert.equal(r1.trace.stop, "evaluation-failed");
  assert.equal(r1.trace.rounds[0].evaluationError, "평가 오류");
  assert.equal(r1.trace.answer, "답:1");
  assert.equal(r1.context, "## a\n\nctx:a");

  const an = fake({ analyze: ["a"], answerError: true });
  const r2 = await planContext("q", { config: config({ mode: "reevaluate" }), ports: an.ports, now: an.now });
  assert.equal(r2.trace.stop, "answer-failed");
  assert.deepEqual(r2.trace.rounds[0].answer, { text: null, error: "답변 실패", ms: 1 });
  assert.equal(r2.trace.rounds[0].evaluation, null);
  assert.equal(r2.trace.answer, undefined);
});

test("진행 알림은 단계 순서대로 오고, 알림이 던져도 계획은 계속된다", async () => {
  const { ports, now } = fake({ analyze: ["a"], prereq: { a: ["p"] }, evaluations: [evalOf(10, ["m"]), evalOf(90)] });
  const stages: string[] = [];
  const { trace } = await planContext("q", {
    config: config({ mode: "reevaluate" }),
    ports,
    now,
    onProgress: (event) => { stages.push(event.stage); throw new Error("알림 실패"); }
  });
  assert.equal(trace.stop, "passed");
  assert.deepEqual(stages, ["analyze", "dependencies", "build", "build", "answer", "evaluate", "reinforce", "dependencies", "build", "answer", "evaluate", "done"]);
});

test("reevaluate: 다시 요구된 기존 top 이 error 면 pending 으로 되돌려 다시 build 한다(재빌드는 보강 라운드 안에서만)", async () => {
  const { ports, log, now } = fake({ analyze: ["a", "b"], failBuildTimes: { b: 1 }, evaluations: [evalOf(10, ["b"]), evalOf(90)] });
  const { context, trace } = await planContext("q", { config: config({ mode: "reevaluate" }), ports, now });
  assert.equal(trace.stop, "passed");
  assert.deepEqual(log.builds, ["a", "b", "b"]);
  const b = trace.items.find((i) => i.name === "b");
  assert.equal(b?.status, "built");
  assert.equal(b?.error, undefined);
  assert.deepEqual(trace.rounds[0].addedItemIds, [], "재빌드는 새 아이템이 아니다");
  assert.deepEqual(trace.waves, [["i1", "i2"], ["i2"]]);
  assert.equal(context, "## a\n\nctx:a\n\n## b\n\nctx:b");
});

test("reevaluate: error/empty 인 비top 사전 아이템이 요구되면 top 승격과 함께 재빌드한다", async () => {
  const { ports, log, now } = fake({ analyze: ["a"], prereq: { a: ["p"] }, failBuildTimes: { p: 1 }, evaluations: [evalOf(10, ["p"]), evalOf(90)] });
  const { context, trace } = await planContext("q", { config: config({ mode: "reevaluate" }), ports, now });
  assert.equal(trace.stop, "passed");
  assert.deepEqual(log.builds, ["p", "a", "p"]);
  assert.equal(trace.items[1].top, true);
  assert.equal(context, "## a\n\nctx:a\n\n## p\n\nctx:p");
});

test("reevaluate: 계속 실패하는 아이템의 재빌드는 maxRounds 번을 넘지 않는다", async () => {
  const always = Array.from({ length: 10 }, () => evalOf(10, ["b"]));
  for (const maxRounds of [0, 1, 3]) {
    const { ports, log, now } = fake({ analyze: ["a", "b"], failBuild: ["b"], evaluations: always });
    const { trace } = await planContext("q", { config: config({ mode: "reevaluate" }, { maxRounds }), ports, now });
    assert.equal(trace.stop, "max-rounds");
    assert.equal(log.builds.filter((n) => n === "b").length, 1 + maxRounds);
    assert.equal(trace.rounds.length, 1 + maxRounds);
  }
});

test("reevaluate: 이미 컨텍스트가 있는 top 만 다시 요구되면 재빌드하지 않고 no-new-items", async () => {
  const { ports, log, now } = fake({ analyze: ["a"], evaluations: [evalOf(10, ["a"])] });
  const { trace } = await planContext("q", { config: config({ mode: "reevaluate" }), ports, now });
  assert.equal(trace.stop, "no-new-items");
  assert.deepEqual(log.builds, ["a"]);
});

test("사전 요구 분석 실패는 trace.levels[].failed 에 남는다(첫 계획과 보강 라운드 모두)", async () => {
  const { ports, now } = fake({ analyze: ["a"], failPrereq: ["a", "m"], evaluations: [evalOf(10, ["m"]), evalOf(90)] });
  const { trace } = await planContext("q", { config: config({ mode: "reevaluate" }), ports, now });
  assert.equal(trace.stop, "passed");
  assert.deepEqual(trace.levels, [
    { level: 2, analyzed: 1, candidates: 0, created: 0, linked: 0, failed: [{ item: "i1", error: "a 분석 실패" }] },
    { level: 2, analyzed: 1, candidates: 0, created: 0, linked: 0, failed: [{ item: "i2", error: "m 분석 실패" }] }
  ]);
});

test("steps: 분석 → seed → 사전 요구 → 중복 정리 → build(웨이브 · 건넨 사전 컨텍스트) → 조립 → 답변 → 평가 → 보강 순서로 기록된다", async () => {
  const { ports, now } = fake({
    analyze: ["환불", "교환"],
    prereq: { 환불: ["고객 등급"], 교환: ["고객-등급"], m: ["고객 등급"] },
    evaluations: [evalOf(60, ["m"]), evalOf(95)]
  });
  const { trace } = await planContext("q", { config: config({ mode: "reevaluate" }), ports, now });
  const steps = trace.steps ?? [];
  assert.deepEqual(steps.map((s) => s.seq), steps.map((_, i) => i + 1), "seq 는 1부터 이어진다");
  assert.ok(steps.every((s, i) => i === 0 || s.at >= steps[i - 1].at), "at 은 줄지 않는다");
  const kinds = steps.map((s) => `${s.round}:${s.kind}`);
  assert.deepEqual(kinds, [
    "0:analyze", "0:seed",
    "0:prerequisites", "0:prerequisites", "0:dedupe", "0:prerequisites",
    "0:build", "0:build", "0:build",
    "0:assemble", "0:answer", "0:evaluate",
    "1:seed", "1:prerequisites", "1:dedupe", "1:build",
    "1:assemble", "1:answer", "1:evaluate"
  ]);
  const analyze = steps[0];
  assert.equal(analyze.kind === "analyze" && analyze.drafts.map((d) => d.name).join(), "환불,교환");
  const seed = steps[1];
  assert.ok(seed.kind === "seed" && seed.source === "query" && seed.method === "name" && seed.created.join() === "i1,i2");
  const dedupe = steps.find((s) => s.kind === "dedupe" && s.round === 0);
  assert.ok(dedupe && dedupe.kind === "dedupe");
  assert.deepEqual(dedupe.candidates, [{ name: "고객 등급", owner: "i1" }, { name: "고객-등급", owner: "i2" }]);
  assert.deepEqual(dedupe.groups, [{ members: [0, 1], target: "i3", existing: false }]);
  const builds = steps.filter((s) => s.kind === "build");
  const refund = builds.find((s) => s.kind === "build" && s.item === "i1");
  assert.ok(refund && refund.kind === "build");
  assert.deepEqual(refund.provided, [{ item: "i3", chars: "ctx:고객 등급".length }]);
  assert.equal(refund.wave, 2, "사전 아이템 다음 웨이브");
  const reinforce = steps.find((s) => s.kind === "seed" && s.round === 1);
  assert.ok(reinforce && reinforce.kind === "seed" && reinforce.source === "evaluation");
  const reinforcedDedupe = steps.find((s) => s.kind === "dedupe" && s.round === 1);
  assert.ok(reinforcedDedupe && reinforcedDedupe.kind === "dedupe");
  assert.deepEqual(reinforcedDedupe.groups, [{ members: [0], target: "i3", existing: true }], "보강이 기존 아이템에 연결된 것도 남는다");
  const evaluate = steps.filter((s) => s.kind === "evaluate");
  assert.deepEqual(evaluate.map((s) => s.kind === "evaluate" && [s.score, s.pass, s.missing]), [[60, false, 1], [95, true, 0]]);
});

test("steps: 실패한 사전 요구 분석 · build 오류도 단계에 남고, decompose 는 조립 단계로 끝난다", async () => {
  const { ports, now } = fake({ analyze: ["a", "b"], failPrereq: ["a"], failBuild: ["b"] });
  const { trace } = await planContext("q", { config: config(), ports, now });
  const steps = trace.steps ?? [];
  const failedPrereq = steps.find((s) => s.kind === "prerequisites" && s.error !== undefined);
  assert.ok(failedPrereq && failedPrereq.kind === "prerequisites");
  assert.equal(failedPrereq.item, "i1");
  assert.deepEqual(failedPrereq.drafts, []);
  const failedBuild = steps.find((s) => s.kind === "build" && s.item === "i2");
  assert.ok(failedBuild && failedBuild.kind === "build");
  assert.equal(failedBuild.status, "error");
  assert.equal(failedBuild.error, "b 실패");
  assert.equal(steps.at(-1)?.kind, "assemble");
});

test("steps: 질의 분석이 실패하면 오류 단계를 부분 trace 에 남기고 그대로 던진다", async () => {
  const { ports, now } = fake({ analyze: new Error("모델 응답 없음") });
  const seen: string[] = [];
  await assert.rejects(planContext("q", { config: config(), ports, now, onTrace: (t) => seen.push(JSON.stringify(t.steps)) }), /모델 응답 없음/);
  assert.equal(seen.length, 1);
  assert.match(seen[0], /"kind":"analyze".*"error":"모델 응답 없음"/);
});

test("onTrace: 단계마다 부분 trace(stop=null)를 건네고 마지막 trace 와 같은 steps 를 가리킨다. 던져도 계획은 계속된다", async () => {
  const { ports, now } = fake({ analyze: ["a"], prereq: { a: ["p"] }, evaluations: [evalOf(90)] });
  const snapshots: { stop: string | null; steps: number; rounds: number; items: number }[] = [];
  let thrown = 0;
  const { trace } = await planContext("q", {
    config: config({ mode: "reevaluate" }), ports, now,
    onTrace: (t) => {
      snapshots.push({ stop: t.stop, steps: t.steps?.length ?? 0, rounds: t.rounds.length, items: t.items.length });
      thrown += 1;
      if (thrown === 2) throw new Error("저장 실패");
    }
  });
  assert.equal(trace.stop, "passed");
  assert.ok(snapshots.length >= trace.steps!.length, "단계마다 한 번 이상");
  assert.ok(snapshots.every((s) => s.stop === null), "진행 중에는 stop=null");
  assert.ok(snapshots.every((s, i) => i === 0 || s.steps >= snapshots[i - 1].steps));
  assert.ok(snapshots.some((s) => s.rounds === 1), "진행 중인 라운드도 보인다");
});

test("ports 의 ref: build 는 라운드 · 아이템 · 건넨 사전 아이템 id 를, prerequisites 는 단계를 받는다", async () => {
  const { ports, now } = fake({ analyze: ["a"], prereq: { a: ["p"] }, evaluations: [evalOf(50, ["m"]), evalOf(95)] });
  const refs: { kind: string; ref: unknown }[] = [];
  const wrapped: PlanPorts = {
    ...ports,
    analyze: (q, ref) => { refs.push({ kind: "analyze", ref }); return ports.analyze(q, ref); },
    prerequisites: (q, item, known, ref) => { refs.push({ kind: `pre:${item.name}`, ref }); return ports.prerequisites(q, item, known, ref); },
    build: (q, item, provided, ref) => { refs.push({ kind: `build:${item.name}`, ref }); return ports.build(q, item, provided, ref); },
    answer: (q, c, ref) => { refs.push({ kind: "answer", ref }); return ports.answer(q, c, ref); },
    evaluate: (q, c, a, ref) => { refs.push({ kind: "evaluate", ref }); return ports.evaluate(q, c, a, ref); }
  };
  await planContext("q", { config: config({ mode: "reevaluate" }), ports: wrapped, now });
  const at = (kind: string) => refs.filter((r) => r.kind === kind).map((r) => r.ref);
  assert.deepEqual(at("analyze"), [{ round: 0 }]);
  assert.deepEqual(at("pre:a"), [{ round: 0, item: "i1", level: 2 }]);
  assert.deepEqual(at("build:a"), [{ round: 0, item: "i1", provided: ["i2"] }]);
  assert.deepEqual(at("build:p"), [{ round: 0, item: "i2", provided: [] }]);
  assert.deepEqual(at("build:m"), [{ round: 1, item: "i3", provided: [] }]);
  assert.deepEqual(at("answer"), [{ round: 0 }, { round: 1 }]);
  assert.deepEqual(at("evaluate"), [{ round: 0 }, { round: 1 }]);
});

test("예산: 의존 그래프를 다 펼친 뒤 만들기 전에 위에서 아래로 상한을 정해 ref 와 아이템에 싣는다. 예산이 없으면 상한이 없다", async () => {
  const limits = { window: 24_000, reserve: 8_000, root: 6_000, node: 4_000, materials: 2_000, reasoning: 1_000, frame: 500, input: 23_000 };
  const spec = { analyze: ["A", "B"], prereq: { A: ["C", "D", "E"] } };
  const budgeted = fake(spec);
  const { trace } = await planContext("q", { config: config(), ports: budgeted.ports, now: budgeted.now, budget: limits });
  // 최상위 2개 → 조립 몫 3000. A 는 의존 3개 → 의존 글 하나의 몫 6000/3 = 2000 이고 C · D · E 의 상한이 된다.
  assert.deepEqual(budgeted.log.refs.A, { round: 0, item: "i1", provided: ["i3", "i4", "i5"], cap: 3000, share: 2000, top: true, ask: "A: A 설명" });
  assert.deepEqual([budgeted.log.refs.B?.cap, budgeted.log.refs.C?.cap, budgeted.log.refs.C?.top], [3000, 2000, false]);
  assert.deepEqual(trace.items.map((item) => item.cap), [3000, 3000, 2000, 2000, 2000]);
  const plain = fake(spec);
  const unbudgeted = await planContext("q", { config: config(), ports: plain.ports, now: plain.now });
  assert.equal(plain.log.refs.A?.cap, undefined);
  assert.ok(unbudgeted.trace.items.every((item) => item.cap === undefined));
});

test("예산: reevaluate 는 보강 라운드에서 늘 최상위 아이템의 몫을 미리 남긴다", async () => {
  const limits = { window: 24_000, reserve: 8_000, root: 6_000, node: 4_000, materials: 2_000, reasoning: 1_000, frame: 500, input: 23_000 };
  const { ports, log, now } = fake({ analyze: ["A"], evaluations: [evalOf(100)] });
  await planContext("q", { config: config({ mode: "reevaluate" }, { maxNewItems: 2, maxRounds: 1 }), ports, now, budget: limits });
  // 최상위 1 + 보강 몫 2 × 1라운드 = 3 → 6000 / 3
  assert.equal(log.refs.A?.cap, 2000);
});
