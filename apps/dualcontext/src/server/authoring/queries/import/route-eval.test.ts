import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fromRouteEvalSet, type RouteEvalEntry } from "./route-eval.js";

// 실제 평가 세트 파일 형식 그대로(test/20261115/route-eval-set.json) 읽힌다.
const file = new URL("../../../../../../../test/20261115/route-eval-set.json", import.meta.url);
const entries = JSON.parse(readFileSync(file, "utf8")) as RouteEvalEntry[];
const researchers = [
  { id: 1, name: "판례" },
  { id: 2, name: "법률 용어" },
  { id: 3, name: "의학 시험" },
  { id: 4, name: "웹 검색" }
];

test("route-eval-set.json: 주제에 걸리면 select, 아니면 avoid, calibration=조정용 · 그 밖=확인용", () => {
  const items = fromRouteEvalSet(entries, researchers[0], researchers);
  const precedent = entries.filter((entry) => entry.topics.some((topic) => topic.some((fragment) => "판례".includes(fragment))));
  assert.ok(precedent.length > 0);
  assert.equal(items.filter((item) => item.expect === "select").length, precedent.length);
  const first = entries.find((entry) => entry.id === 3) as RouteEvalEntry;
  assert.deepEqual(items.find((item) => item.text === first.query), { text: first.query, expect: "select", purpose: "tune", expectedOthers: [] });
  const legal = items.find((item) => item.text === entries.find((entry) => entry.id === 1)?.query);
  assert.deepEqual(legal?.expect, "avoid");
  assert.deepEqual(legal?.expectedOthers, [2], "그 질의의 주인(법률 용어)이 expectedOthers");
  assert.ok(items.some((item) => item.purpose === "verify"));
  const purposes = new Map(entries.map((entry) => [entry.query, entry.set === "calibration" ? "tune" : "verify"]));
  for (const item of items) assert.equal(item.purpose, purposes.get(item.text));
});

test("allowed 에만 걸리면 중립(건너뜀), 공통 세트(target null)는 무관 질의만", () => {
  const sample: RouteEvalEntry[] = [
    { set: "real", query: "q1", topics: [["의학"]], allowed: ["웹 검색"] },
    { set: "calibration", query: "q2", topics: [], allowed: [] },
    { set: "heldout", query: "q3", topics: [["웹"]], allowed: [] }
  ];
  assert.deepEqual(fromRouteEvalSet(sample, researchers[3], researchers).map((item) => [item.text, item.expect]), [["q2", "avoid"], ["q3", "select"]]);
  assert.deepEqual(fromRouteEvalSet(sample, null, researchers), [{ text: "q2", expect: "avoid", purpose: "tune" }]);
  const unrelated = entries.filter((entry) => entry.topics.length === 0).length;
  assert.equal(fromRouteEvalSet(entries, null, researchers).length, unrelated);
});
