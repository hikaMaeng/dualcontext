import assert from "node:assert/strict";
import test from "node:test";
import type { Researcher, StageConfig } from "dualcontext_domain/common";
import { canonicalJson, majorityIds, sameRouting } from "./baseline.js";

const researcher = (id: number, description: string, over: Partial<Researcher> = {}): Researcher => ({
  id, name: `r${id}`, description, keywords: [], enabled: true, type: "folder", config: {}, procedureIds: [], defaultProcedureId: null, groupId: 1, router: null, routing: null, ...over
});
const stage: StageConfig = { steps: [{ type: "llm", topK: 2, prompt: "{{candidates}}", showScores: false, allowNone: true, parts: false, onError: "none" }] };

test("키 순서만 다른 객체는 같은 정규 JSON, undefined 항목은 빠진다", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: undefined } }), canonicalJson({ a: { d: [1, { x: 1, y: 2 }] }, b: 1 }));
});

test("라우팅상 같음: 같은 단계 · 같은 후보 라우팅 항목. 수집 설정 · 절차만 달라도 같고, 글 · 라우터 · 후보 구성이 다르면 다르다", () => {
  const base = { stage, candidates: [researcher(1, "날씨"), researcher(2, "법 판례")] };
  assert.equal(sameRouting({ stage, candidates: [researcher(1, "날씨"), researcher(2, "법 판례", { config: { topK: 9 }, procedureIds: [3] })] }, base), true);
  assert.equal(sameRouting({ stage, candidates: [researcher(1, "날씨"), researcher(2, "법 판례", { routing: undefined })] }, base), true, "routing 없음 = null");
  assert.equal(sameRouting({ stage, candidates: [researcher(1, "날씨"), researcher(2, "법 판례 해석")] }, base), false);
  assert.equal(sameRouting({ stage, candidates: [researcher(1, "날씨"), researcher(2, "법 판례", { routing: { exclude: "요리" } })] }, base), false);
  assert.equal(sameRouting({ stage, candidates: [researcher(1, "날씨")] }, base), false, "초안이 후보에서 빠짐(기준에는 있음)");
  assert.equal(sameRouting({ stage: { steps: [] }, candidates: base.candidates }, base), false);
});

test("과반: 반복 중 과반에 든 id 만, 한 회 안의 중복은 한 번으로 센다", () => {
  assert.deepEqual(majorityIds([[1, 2], [2], [2, 3]], 3), [2]);
  assert.deepEqual(majorityIds([[1, 1], [], []], 3), []);
  assert.deepEqual(majorityIds([[1], [1]], 2), [1]);
  assert.deepEqual(majorityIds([[1], []], 2), []);
});
