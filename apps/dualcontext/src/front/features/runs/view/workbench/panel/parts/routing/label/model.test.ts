/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoutingTrace } from "dualcontext_domain/common";
import { labelRows } from "./model";

const researchers = [{ id: 1, name: "법령" }, { id: 2, name: "판례" }, { id: 3, name: "웹 검색" }];

test("점수표 조사원 + 쓰인 조사원, 선택 먼저 · 점수 순, 지워진 조사원은 id null", () => {
  const routing: RoutingTrace = { researchers: [{ name: "판례", score: 0.7476, selected: true }, { name: "법령", score: 0.692, selected: false }, { name: "옛 조사원", score: 0.8, selected: false }], procedures: [] };
  const rows = labelRows(routing, ["판례"], researchers);
  assert.deepEqual(rows.map((r) => [r.name, r.id, r.selected]), [["판례", 2, true], ["옛 조사원", null, false], ["법령", 1, false]]);
});

test("점수표가 비면(LLM · 키워드 라우팅) 모든 조사원을 후보로 두고 쓰인 것을 선택으로 표시한다", () => {
  const rows = labelRows({ researchers: [], procedures: [] }, ["웹 검색"], researchers);
  assert.deepEqual(rows.map((r) => [r.name, r.selected]), [["웹 검색", true], ["법령", false], ["판례", false]]);
  assert.deepEqual(labelRows(null, [], []), []);
});
