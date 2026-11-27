/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { maxExamples, normalizeProfile, parseExamples, sameList, withField } from "./model";

test("예시 질의: 줄마다 하나, 빈 줄 · 중복 제거, 상한", () => {
  assert.deepEqual(parseExamples(" 임대차 갱신 \n\n임대차 갱신\r\n보증금 반환\n"), ["임대차 갱신", "보증금 반환"]);
  assert.equal(parseExamples(Array.from({ length: 30 }, (_, i) => `q${i}`).join("\n")).length, maxExamples);
});

test("빈 필드는 빼고 모두 비면 null", () => {
  assert.equal(normalizeProfile({ embeddingText: " ", scope: "", examples: [] }), null);
  assert.deepEqual(normalizeProfile({ scope: "법령", exclude: "" }), { scope: "법령" });
  assert.deepEqual(withField(null, "exclude", "판례 해설"), { exclude: "판례 해설" });
  assert.equal(withField({ scope: "a" }, "scope", ""), null);
});

test("목록 비교", () => {
  assert.equal(sameList(["a"], ["a"]), true);
  assert.equal(sameList(["a"], ["a", "b"]), false);
});
