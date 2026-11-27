import assert from "node:assert/strict";
import test from "node:test";
import type { Evidence } from "dualcontext_domain/common";
import { dataConflictTerms, exclusionClauses, minSampleHits } from "./conflict.js";

const samples = (texts: string[]): Evidence[] => texts.map((excerpt, index) => ({ kind: "chunk", ref: String(index), excerpt }));
const cooling = samples(["냉각 설비 개스킷 교체 주기", "냉각탑 설비 점검 절차", "열교환기 개스킷 상태", "볼트 조임 토크 기준"]);

test("제외 마디: 범위 쪽(-며 앞)은 빼고 제외 표지가 있는 쪽만", () => {
  assert.deepEqual(exclusionClauses("냉각 설비 지침에 한정되며 행사 공지는 포함하지 않습니다."), ["행사 공지는 포함하지 않습니다."]);
  assert.deepEqual(exclusionClauses("행사 사진 모음. 설비 · 기술 문의는 다루지 않는다"), ["설비 · 기술 문의는 다루지 않는다"]);
  assert.deepEqual(exclusionClauses("Event photos, not covering maintenance."), [" not covering maintenance."]);
  assert.deepEqual(exclusionClauses("Event photos; excludes maintenance manuals"), [" excludes maintenance manuals"]);
});

test("표본 여러 곳에 나오는 낱말만 충돌로 본다(4개 중 2개 이상), 흔한 말 · 범위 · 키워드는 보지 않는다", () => {
  assert.equal(minSampleHits(1), 1);
  assert.equal(minSampleHits(4), 2);
  assert.equal(minSampleHits(20), 3);
  assert.deepEqual(dataConflictTerms({ routing: { exclude: "설비 유지보수, 개스킷 교체" } }, cooling), ["설비", "개스킷"]);
  assert.deepEqual(dataConflictTerms({ routing: { exclude: "볼트 체결" } }, cooling), [], "한 표본에만 나오는 낱말");
  assert.deepEqual(dataConflictTerms({ routing: { exclude: "관련 자료 문서" } }, cooling), [], "흔한 말");
  assert.deepEqual(dataConflictTerms({ description: "냉각 설비 개스킷 지침에 한정되며 행사 공지는 제외한다.", routing: { scope: "설비 개스킷" }, keywords: ["설비"] }, cooling), []);
  assert.deepEqual(dataConflictTerms({ routing: { exclude: "설비" } }, []), [], "표본이 없으면 판단하지 않는다");
});
