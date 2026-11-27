/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DraftSuggestion } from "dualcontext_domain/common";
import { groupEvidence, hasEvidence, keywordDiff, percent, suggestionPatch } from "./model";

const suggestion: DraftSuggestion = {
  description: "대법원 판례의 쟁점과 판단",
  keywords: ["판례", "대법원"],
  routing: { scope: "판례 해석" },
  rationale: "표본 청크 3개",
  evidence: [{ kind: "title", ref: "doc-1", excerpt: "대법원 2020다1" }, { kind: "chunk", ref: "c-9", excerpt: "..." }]
};

test("받아들일 부분만 패치에 담는다", () => {
  assert.deepEqual(suggestionPatch(suggestion, "description"), { description: suggestion.description });
  assert.deepEqual(suggestionPatch(suggestion, "keywords"), { keywords: suggestion.keywords });
  assert.deepEqual(suggestionPatch(suggestion, "all"), { description: suggestion.description, keywords: suggestion.keywords, routing: suggestion.routing });
  assert.deepEqual(suggestionPatch({ ...suggestion, routing: undefined }, "all"), { description: suggestion.description, keywords: suggestion.keywords });
});

test("키워드 차이는 대소문자 · 공백을 무시한다", () => {
  assert.deepEqual(keywordDiff(["법", " API "], ["api", "판례"]), { added: ["판례"], removed: ["법"], kept: ["api"] });
});

test("근거는 청크 · 제목 순으로 묶고, 근거 없는 제안은 받아들일 수 없다", () => {
  assert.deepEqual(groupEvidence(suggestion.evidence).map((group) => group.kind), ["chunk", "title"]);
  assert.equal(hasEvidence(suggestion), true);
  assert.equal(hasEvidence({ evidence: [] }), false);
  assert.equal(percent(0.666), "67%");
});
