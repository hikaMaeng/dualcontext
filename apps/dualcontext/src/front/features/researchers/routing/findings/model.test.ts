/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoutingFinding } from "dualcontext_domain/common";
import { baseDraft } from "../store/fake";
import { countOpen, findingInput, sortFindings } from "./model";

const finding = (id: number, status: RoutingFinding["status"], updatedAt: string): RoutingFinding => ({
  id, target: { kind: "researcher", id: 7 }, observation: "o", evidence: { runIds: [], queries: [], reports: [] }, settings: null, author: "a", status, createdAt: updatedAt, updatedAt
});

test("열린 기록 먼저, 그 안에서는 최근 것 먼저", () => {
  const sorted = sortFindings([finding(1, "applied", "2026-11-01"), finding(2, "open", "2026-10-01"), finding(3, "open", "2026-11-02"), finding(4, "disproved", "2026-11-03")]);
  assert.deepEqual(sorted.map((f) => f.id), [3, 2, 1, 4]);
  assert.equal(countOpen(sorted), 2);
});

test("작성 화면 기록은 작성 시점 설정을 함께 남기고 열린 상태로 시작한다", () => {
  const input = findingInput(baseDraft, "  설명을 좁히자 이웃 오선택이 줄었다 ", "admin-ui");
  assert.equal(input.observation, "설명을 좁히자 이웃 오선택이 줄었다");
  assert.deepEqual(input.target, { kind: "researcher", id: 7 });
  assert.equal(input.status, "open");
  assert.deepEqual(input.settings, { name: "법령", description: "법령 조문 해석", keywords: ["법"], groupId: 1, routing: null });
});
