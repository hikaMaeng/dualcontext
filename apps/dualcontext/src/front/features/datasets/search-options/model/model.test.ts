/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { blankSearchOptions, searchOptionProblems, searchOptionsFromConfig, searchOptionsToConfig } from "./index";

test("저장된 검색 옵션을 폼 값으로 읽고 그대로 되돌린다", () => {
  const config = { datasetId: 3, topK: 5, perDoc: 2, minScore: 0.45, identifierSearch: false };
  const form = searchOptionsFromConfig(config);
  assert.deepEqual(form, { perDoc: "2", minScore: "0.45", identifierSearch: "off" });
  assert.deepEqual(searchOptionsToConfig(form), { perDoc: 2, minScore: 0.45, identifierSearch: false });
});

test("minScore 0 은 생략이 아니라 0 으로 저장된다", () => {
  assert.deepEqual(searchOptionsToConfig(searchOptionsFromConfig({ minScore: 0 })), { minScore: 0 });
});

test("빈 값 · 자동은 키를 넣지 않는다(서버 기본값)", () => {
  assert.deepEqual(searchOptionsFromConfig({ datasetId: 1 }), blankSearchOptions);
  assert.deepEqual(searchOptionsToConfig(blankSearchOptions), {});
  assert.deepEqual(searchOptionsToConfig({ ...blankSearchOptions, identifierSearch: "on" }), { identifierSearch: true });
});

test("범위 검사는 서버 스키마와 같다(perDoc 1~20 정수, minScore 0~1)", () => {
  assert.deepEqual(searchOptionProblems(blankSearchOptions), []);
  assert.deepEqual(searchOptionProblems({ perDoc: "20", minScore: "1", identifierSearch: "auto" }), []);
  assert.deepEqual(searchOptionProblems({ perDoc: "0", minScore: "1.2", identifierSearch: "auto" }), ["per-doc-invalid", "min-score-invalid"]);
  assert.deepEqual(searchOptionProblems({ perDoc: "1.5", minScore: "-0.1", identifierSearch: "auto" }), ["per-doc-invalid", "min-score-invalid"]);
  assert.deepEqual(searchOptionProblems({ perDoc: "21", minScore: "x", identifierSearch: "auto" }), ["per-doc-invalid", "min-score-invalid"]);
});
