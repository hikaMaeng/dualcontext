/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoutingFinding } from "dualcontext_domain/common";
import { baseDraft } from "../store/fake";
import { countOpen, findingInput, measureInput, measureOf, sortFindings, targetOf, targetsFor } from "./model";

const finding = (id: number, status: RoutingFinding["status"], updatedAt: string, target: RoutingFinding["target"] = { kind: "researcher", id: 7 }): RoutingFinding => ({
  id, target, observation: "o", evidence: { runIds: [], queries: [], reports: [] }, settings: null, author: "a", status, createdAt: updatedAt, updatedAt
});
const groups = [{ id: 1, name: "기본", description: "", routerId: 3, procedureRouterId: null }, { id: 2, name: "코드", description: "", routerId: 9, procedureRouterId: null }];
const routers = [{ id: 3, name: "전역 라우터", stage: { steps: [] } }];

test("대상: 저장된 조사원 · 소속 그룹 · 그룹 라우터. 새 조사원은 그룹 · 라우터만, 지워진 라우터는 뺀다", () => {
  assert.deepEqual(targetsFor(baseDraft, groups, routers).map((x) => `${x.kind}:${x.id}:${x.name}`), ["researcher:7:법령", "group:1:기본", "router:3:전역 라우터"]);
  assert.deepEqual(targetsFor({ ...baseDraft, id: null }, groups, routers).map((x) => x.kind), ["group", "router"]);
  assert.deepEqual(targetsFor({ ...baseDraft, groupId: 2 }, groups, routers).map((x) => x.kind), ["researcher", "group"]);
  const targets = targetsFor(baseDraft, groups, routers);
  assert.equal(targetOf(finding(1, "open", "x", { kind: "router", id: 3 }), targets)?.name, "전역 라우터");
  assert.equal(targetOf(finding(1, "open", "x", { kind: "router", id: 4 }), targets), null);
});

test("여러 대상 목록을 합치면 같은 id 는 하나, 열린 기록 먼저 · 최근 것 먼저", () => {
  const sorted = sortFindings([finding(1, "applied", "2026-11-01"), finding(2, "open", "2026-10-01"), finding(3, "open", "2026-11-02"), finding(4, "disproved", "2026-11-03"), finding(3, "open", "2026-11-02")]);
  assert.deepEqual(sorted.map((f) => f.id), [3, 2, 1, 4]);
  assert.equal(countOpen(sorted), 2);
});

test("작성 화면 기록은 고른 대상과 작성 시점 설정을 남기고 열린 상태로 시작한다", () => {
  const input = findingInput({ kind: "group", id: 1 }, baseDraft, "  설명을 좁히자 이웃 오선택이 줄었다 ", "admin-ui");
  assert.equal(input.observation, "설명을 좁히자 이웃 오선택이 줄었다");
  assert.deepEqual(input.target, { kind: "group", id: 1 });
  assert.equal(input.status, "open");
  assert.deepEqual(input.settings, { researcherId: 7, name: "법령", description: "법령 조문 해석", keywords: ["법"], groupId: 1, routing: null });
});

test("개선 재측정 기록은 전 · 후 점검 id 와 확인용 지표를 남기고 다시 읽힌다", () => {
  const input = measureInput(7, { diagnosis: "llm-rejected", sourceCheckId: 4, beforeCheckId: 10, afterCheckId: 11, stages: ["embedding", "llm"], verify: { before: { queries: 2 }, after: { queries: 2 } }, worsened: ["positiveSelectRate"], proposal: { description: "d" } }, "admin-ui:improve");
  const saved: RoutingFinding = { ...finding(9, "open", "x"), ...input, id: 9 };
  const record = measureOf(saved);
  assert.equal(record?.beforeCheckId, 10);
  assert.equal(record?.afterCheckId, 11);
  assert.deepEqual(record?.worsened, ["positiveSelectRate"]);
  assert.match(input.observation, /#10 -> #11/);
  assert.equal(measureOf(finding(1, "open", "x")), null);
});
