/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { draftVerdicts, orderLanes, type Lane } from "./model";

const item = (name: string, rank: number | null, score: number | null, draft = false) => ({ name, draft, score, rank, passed: rank !== null && rank <= 1, reason: rank === null ? "below-min-score" : null });

test("질의마다 초안이 든 갈래를 앞에, 갈래 안은 순위 → 점수 순", () => {
  const lanes: Lane[] = [
    { asked: "q", group: "코드", items: [item("코드A", 1, 0.8)] },
    { asked: "q", group: "기본", items: [item("웹", null, 0.4), item("초안", 2, 0.69, true), item("판례", 1, 0.75)] },
    { asked: "q-part", group: "기본", items: [item("초안", 1, 0.8, true)] }
  ];
  const ordered = orderLanes(lanes);
  assert.deepEqual(ordered.map((lane) => `${lane.asked}/${lane.group}`), ["q/기본", "q/코드", "q-part/기본"]);
  assert.deepEqual(ordered[0].items.map((x) => x.name), ["판례", "초안", "웹"]);
  assert.deepEqual(draftVerdicts(ordered).map((v) => `${v.asked}:${v.item.rank}`), ["q:2", "q-part:1"]);
});
