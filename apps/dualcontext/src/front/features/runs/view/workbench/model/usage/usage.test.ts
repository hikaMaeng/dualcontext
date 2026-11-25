import assert from "node:assert/strict";
import test from "node:test";
import { entriesOf, graphNodeKey } from "./index.js";

test("중복 정리는 후보를 낸 노드에, 나머지 키는 그대로", () => {
  assert.deepEqual(["dedupe:0:seed", "dedupe:0:2", "dedupe:2:seed", "item:i3", "query", "answer:before"].map(graphNodeKey), ["analyze", "analyze", "evaluate:1", "item:i3", "query", "answer:before"]);
});

test("노드의 항목에는 그 노드에 실린 중복 정리가 포함된다. 장부가 없으면 빈 목록", () => {
  const entry = (node: string) => ({ node }) as never;
  const usage = { entries: [entry("analyze"), entry("dedupe:0:seed"), entry("item:i1")] } as never;
  assert.equal(entriesOf(usage, "analyze").length, 2);
  assert.deepEqual(entriesOf(null, "analyze"), []);
});
