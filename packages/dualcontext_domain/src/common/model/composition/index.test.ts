import assert from "node:assert/strict";
import test from "node:test";
import { emptyTally, type RunUsage, type UsageEntry } from "../usage/index.js";
import { compositionOf, maxCompositionRuns, nodeKindOf, parseRunIds, scopeOf } from "./index.js";

const entry = (node: string, stage: UsageEntry["stage"], input: number, output: number, extra: Partial<UsageEntry> = {}): UsageEntry => ({
  ...emptyTally(), calls: 1, node, stage, kind: "chat", server: "s", model: "m", input, output, ...extra
});
const usage = (entries: UsageEntry[], extra: Partial<RunUsage> = {}): RunUsage => ({ tokenizer: "t", entries, requests: [], droppedRequests: 0, materials: [], contexts: {}, context: null, ...extra });

test("scopeOf: 비교 답변(answer:before · after)과 기록 검색은 생성이 아니다. 재평가 라운드의 답변은 생성이다", () => {
  assert.equal(scopeOf({ node: "answer:before", stage: "answer" }), "compare");
  assert.equal(scopeOf({ node: "answer:after", stage: "answer" }), "compare");
  assert.equal(scopeOf({ node: "answer:0", stage: "answer" }), "generation");
  assert.equal(scopeOf({ node: "query", stage: "run-search" }), "record");
});

test("nodeKindOf: 번호를 떼되 비교 답변은 그대로", () => {
  assert.deepEqual(["item:i3", "dedupe:0:seed", "answer:1", "answer:after", "fit", "classic"].map(nodeKindOf), ["item", "dedupe", "answer", "answer:after", "fit", "classic"]);
});

test("compositionOf: 비중은 생성 범위의 채팅 안에서 내고, 비교 답변 · 임베딩은 분리한다", () => {
  const composition = compositionOf([
    {
      usage: usage([
        entry("item:i1", "researcher-routing", 500, 100, { router: "코드", reasoning: 90 }),
        entry("item:i2", "researcher-routing", 300, 0, { router: "코드" }),
        entry("fit", "fit", 50, 50),
        entry("answer:before", "answer", 10, 1000),
        entry("query", "run-search", 20, 0, { kind: "embedding" })
      ], {
        routes: [{ node: "item:i1", router: "코드", candidates: 40, selected: 0 }, { node: "item:i2", router: "코드", candidates: 40, selected: 2 }, { node: "item:i1", router: "키워드", candidates: 3, selected: 1 }],
        materials: [{ node: "item:i1", researcher: "법률", count: 3, tokens: 700, chars: 1 }, { node: "item:i2", researcher: "법률", count: 2, tokens: 100, chars: 1 }],
        context: { tokens: 400, chars: 1 }
      }),
      budget: { limits: null, size: "small", caps: {}, droppedFits: 0, fits: [{ node: "fit", kind: "final", cap: 100, before: 900, after: 90, method: "compressed", attempts: 1, keys: { total: 0, kept: 0 }, priority: { total: 0, kept: 0 }, added: 0 }] }
    }
  ], nodeKindOf);
  assert.equal(composition.chat.generation.input + composition.chat.generation.output, 1000);
  assert.equal(composition.chat.compare.output, 1000);
  assert.equal(composition.embedding.record.input, 20);
  assert.deepEqual(composition.stages.map((row) => [row.key, row.share]), [["researcher-routing", 0.9], ["fit", 0.1]]);
  assert.deepEqual(composition.nodes.map((row) => [row.key, row.share]), [["item", 0.9], ["fit", 0.1]]);
  assert.equal(composition.cells.length, 2);
  const [code, keyword] = composition.routers;
  assert.deepEqual([code.key, code.judged, code.candidates, code.selected, code.empty, code.share], ["코드", 2, 80, 2, 1, 0.9]);
  assert.deepEqual([keyword.key, keyword.judged, keyword.calls, keyword.share], ["키워드", 1, 0, 0]);
  assert.deepEqual(composition.materials, [{ key: "법률", nodes: 2, count: 5, tokens: 800 }]);
  assert.deepEqual(composition.fits, [{ key: "final", count: 1, before: 900, after: 90 }]);
  assert.equal(composition.contextTokens, 400);
});

test("compositionOf: 실행이 여럿이면 합친다. 토큰이 없으면 비중 0", () => {
  const one = { usage: usage([entry("item:i1", "collect", 10, 10)]) };
  const two = compositionOf([one, one], nodeKindOf);
  assert.equal(two.runs, 2);
  assert.equal(two.stages[0].input, 20);
  assert.equal(two.stages[0].share, 1);
  assert.equal(compositionOf([{ usage: usage([entry("a", "collect", 0, 0)]) }]).stages[0].share, 0);
});

test("parseRunIds: 범위 · 목록 · # 표기. 틀리면 null", () => {
  assert.deepEqual(parseRunIds("354, 350-352,#351"), [350, 351, 352, 354]);
  for (const bad of ["", "a", "5-3", "0", "1;2", `1-${maxCompositionRuns + 1}`, "1-150,200-300"]) assert.equal(parseRunIds(bad), null, bad);
});
