import assert from "node:assert/strict";
import test from "node:test";
import { generateRequest, neighborsRequest, profileRequest, suggestRequest } from "../../admin/authoring-assist/schema.js";
import { checkRequest, embeddingCheckRequest, lintRequest } from "../../admin/authoring/schema.js";
import { draftSchema } from "./schema.js";

const blank = { id: null, name: "", description: "", keywords: ["", "  ", " 판례 "], type: "folder", config: {}, groupId: 1, enabled: true, router: null };

test("초안 스키마는 하나: 이름이 빈 새 초안이 점검 · 작성 지원 어느 경로에서도 400 이 되지 않는다", () => {
  assert.deepEqual(draftSchema.parse(blank).keywords, ["판례"], "빈 키워드 칸은 버리고 공백은 지운다");
  for (const [name, schema, body] of [
    ["lint", lintRequest, { draft: blank }],
    ["embedding-check", embeddingCheckRequest, { draft: blank }],
    ["checks", checkRequest, { draft: blank, stages: ["embedding"] }],
    ["profile", profileRequest, { draft: blank }],
    ["neighbors", neighborsRequest, { draft: blank }],
    ["suggest", suggestRequest, { mode: "draft", draft: blank }],
    ["generate", generateRequest, { draft: blank, positive: 1, neighbor: 1 }]
  ] as const) {
    const parsed = schema.safeParse(body);
    assert.ok(parsed.success, `${name}: ${parsed.success ? "" : parsed.error.message}`);
  }
  assert.equal(draftSchema.safeParse({ ...blank, groupId: 0 }).success, false, "그룹은 1 이상");
  assert.equal(draftSchema.safeParse({ ...blank, name: "가".repeat(201) }).success, false, "이름 상한 200");
});
