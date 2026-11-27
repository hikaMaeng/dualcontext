/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { lintDetail, lintText } from "./model";

test("경고 세부: 용어 · 이웃 유사도 · 수치/기준", () => {
  assert.equal(lintDetail({ code: "short-description", value: 12, threshold: 40 }), "12 / 40");
  assert.equal(lintDetail({ code: "catch-all", terms: ["모든", "무엇이든"] }), "모든, 무엇이든");
  assert.equal(lintDetail({ code: "neighbor-too-similar", neighbor: { id: 2, name: "판례", similarity: 0.9312 } }), "판례 0.931");
  assert.equal(lintDetail({ code: "empty-description" }), "");
});

test("모든 경고 코드에 문구 키가 있다", () => {
  assert.equal(Object.keys(lintText).length, 6);
  for (const key of Object.values(lintText)) assert.match(key, /^researchers\.routing\.lint\.[a-z_]+\.alert$/);
});
