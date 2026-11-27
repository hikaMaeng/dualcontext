/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { candidateToInput, countQueries, hasQuery, parseImport, toInputs, type QueryItem } from "./model";

test("route-eval 모양: 대상 이름이 topics 에 있으면 select, allowed 에만 있으면 건너뜀, 없으면 avoid. calibration 만 조정용", () => {
  const text = JSON.stringify([
    { set: "calibration", query: "민법 제750조 판례", topics: [["판례"]], allowed: [] },
    { set: "heldout", query: "천식 환자 검사", topics: [["의학"]], allowed: [] },
    { set: "heldout", query: "판례 용어", topics: [["법률 용어"]], allowed: ["판례"] },
    { set: "real", query: "", topics: [], allowed: [] }
  ]);
  const parsed = parseImport(text, "판례", "x");
  assert.ok(!("error" in parsed));
  assert.deepEqual(parsed.sets, [
    { set: "calibration", items: [{ text: "민법 제750조 판례", expect: "select", purpose: "tune" }] },
    { set: "heldout", items: [{ text: "천식 환자 검사", expect: "avoid", purpose: "verify" }] }
  ]);
  assert.equal(parsed.skipped, 2);
});

test("일반 모양: {set, items} 와 expect · purpose 명시", () => {
  const parsed = parseImport(JSON.stringify({ set: "mine", items: [{ text: "a", expect: "select", purpose: "tune" }, { text: "b", expect: "avoid" }] }), "법령", "fallback");
  assert.ok(!("error" in parsed));
  assert.deepEqual(parsed.sets[0].items, [{ text: "a", expect: "select", purpose: "tune" }, { text: "b", expect: "avoid", purpose: "verify" }]);
  assert.equal(parsed.sets[0].set, "mine");
});

test("해석 실패와 빈 세트", () => {
  assert.deepEqual(parseImport("{", "a", "x"), { error: "parse" });
  assert.deepEqual(parseImport('{"x":1}', "a", "x"), { error: "parse" });
  assert.deepEqual(parseImport("[]", "a", "x"), { error: "empty" });
});

test("로그 후보 → 실제 질의: 글을 복사하고 실행 id · 계획 아이템 여부를 남긴다", () => {
  const input = candidateToInput({ runId: 36, createdAt: "", query: "임대차 갱신", reason: "near-threshold", score: 0.69, threshold: 0.72, selected: [], planItem: true }, 7, "select", "verify");
  assert.deepEqual(input, { researcherId: 7, text: "임대차 갱신", kind: "real", purpose: "verify", expect: "select", expectedOthers: [], source: { generator: "log", runId: 36, planItem: true } });
});

test("요청 모양은 화면 필드를 떼고 같은 글 · 기대의 중복을 하나로 줄인다. 집계는 종류 · 목적별", () => {
  const item = (text: string, over: Partial<QueryItem> = {}): QueryItem => ({ id: null, common: false, researcherId: 7, text, kind: "manual", purpose: "tune", expect: "select", expectedOthers: [], source: {}, ...over });
  const items = [item("a"), item("a", { id: 3 }), item("a", { expect: "avoid", kind: "unrelated", common: true, purpose: "verify" })];
  const inputs = toInputs(items);
  assert.equal(inputs.length, 2);
  assert.ok(!("id" in inputs[0]) && !("common" in inputs[0]));
  assert.deepEqual(countQueries(items), { kinds: { manual: 2, unrelated: 1 }, tune: 2, verify: 1 });
  assert.equal(hasQuery(items, " a "), true);
});
