/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingReadiness } from "./index";

test("데이터셋 조사원이 ready 가 아닐 때만 배지 상태를 돌려준다", () => {
  assert.equal(pendingReadiness({ type: "pgvector", datasetReadiness: "building" }), "building");
  assert.equal(pendingReadiness({ type: "pgvector", datasetReadiness: "failed" }), "failed");
  assert.equal(pendingReadiness({ type: "pgvector", datasetReadiness: "empty" }), "empty");
  assert.equal(pendingReadiness({ type: "pgvector", datasetReadiness: "ready" }), null);
});

test("옛 테이블(값 없음) · 다른 타입은 배지가 없다", () => {
  assert.equal(pendingReadiness({ type: "pgvector" }), null);
  assert.equal(pendingReadiness({ type: "folder", datasetReadiness: "empty" }), null);
});
