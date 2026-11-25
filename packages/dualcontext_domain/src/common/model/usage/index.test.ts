import assert from "node:assert/strict";
import test from "node:test";
import { emptyTally, groupUsage, splitUsage, sumTally, type UsageEntry } from "./index.js";

const entry = (node: string, stage: UsageEntry["stage"], input: number, output: number): UsageEntry => ({ ...emptyTally(), node, stage, kind: "chat", server: "s", model: "m", calls: 1, input, output });

test("합계는 모든 수를 더한다", () => {
  const total = sumTally([entry("a", "writer", 10, 2), entry("b", "answer", 5, 7)]);
  assert.deepEqual([total.calls, total.input, total.output], [2, 15, 9]);
  assert.deepEqual(sumTally([]), emptyTally());
});

test("채팅과 임베딩은 따로 합친다", () => {
  const split = splitUsage([entry("a", "writer", 10, 2), { ...entry("a", "collect", 7, 0), kind: "embedding" }]);
  assert.deepEqual([split.chat.input, split.chat.output, split.embedding.input, split.embedding.calls], [10, 2, 7, 1]);
});

test("묶음은 토큰이 많은 순이고 원본을 바꾸지 않는다", () => {
  const entries = [entry("a", "writer", 1, 1), entry("b", "answer", 50, 0), entry("a", "assess", 3, 0)];
  assert.deepEqual(groupUsage(entries, (e) => e.node).map((g) => [g.key, g.input, g.calls]), [["b", 50, 1], ["a", 4, 2]]);
  assert.equal(entries[0].input, 1);
});
