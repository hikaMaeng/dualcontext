import assert from "node:assert/strict";
import test from "node:test";
import { emptyTally, type RunUsage } from "dualcontext_domain/common";
import { compositionSide, readComposition } from "./index.js";

const usage = (input: number): RunUsage => ({
  tokenizer: "t", requests: [], droppedRequests: 0, materials: [], contexts: {}, context: { tokens: 7, chars: 7 },
  entries: [
    { ...emptyTally(), calls: 1, node: "item:i1", stage: "collect", kind: "chat", server: "s", model: "m", input, output: 0 },
    { ...emptyTally(), calls: 1, node: "answer:before", stage: "answer", kind: "chat", server: "s", model: "m", input: 999, output: 0 }
  ]
});
const row = (id: number, ledger: RunUsage | null) => ({ id, query: `q${id}`, status: "ok", mode: null, durationMs: 1, usage: ledger, budget: null });

test("compositionSide: 장부가 없거나 없는 번호는 missing, 실행의 합계는 생성 범위만, 노드는 종류로 묶는다", () => {
  const side = compositionSide([3, 1, 2], [row(2, usage(20)), row(1, usage(10)), row(3, null)]);
  assert.deepEqual(side.runs.map((run) => [run.id, run.total, run.mode, run.context]), [[1, 10, "classic", 7], [2, 20, "classic", 7]]);
  assert.deepEqual(side.missing, [3]);
  assert.deepEqual(side.composition.nodes.map((node) => [node.key, node.input]), [["item", 30]]);
});

test("readComposition: 두 쪽의 번호를 한 번에 읽는다. b 가 없으면 null", async () => {
  const asked: unknown[] = [];
  const pool = { query: async (_text: string, values: unknown[]) => (asked.push(values[0]), { rows: [row(1, usage(5))] }) } as never;
  const report = await readComposition(pool, [1], [1, 4]);
  assert.deepEqual(asked, [[1, 4]]);
  assert.deepEqual(report.b?.missing, [4]);
  assert.equal((await readComposition(pool, [1], null)).b, null);
});
