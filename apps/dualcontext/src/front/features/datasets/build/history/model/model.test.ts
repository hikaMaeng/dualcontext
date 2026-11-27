/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatasetBuild } from "dualcontext_domain/common";
import { historyKey, revisionSummary } from "./index";

test("revision 요약: HF 는 sha 앞 12자, 파일은 개수, 테이블은 행 수", () => {
  assert.deepEqual(revisionSummary({ kind: "huggingface", sha: "0123456789abcdef", parquet: true, files: [] }), { kind: "huggingface", value: "0123456789ab" });
  assert.deepEqual(revisionSummary({ kind: "files", files: [{ path: "a", size: 1, sha256: "x" }, { path: "b", size: 2, sha256: "y" }] }), { kind: "files", value: "2" });
  assert.equal(revisionSummary({ kind: "table", rows: 5 })?.kind, "table");
  assert.equal(revisionSummary(null), null);
});

test("이력 열쇠는 최신 빌드 id · 상태로만 바뀐다(진행 개수로는 안 바뀐다)", () => {
  const build = { id: 3, status: "embedding" } as DatasetBuild;
  assert.equal(historyKey(1, build), historyKey(1, { ...build, counts: { ...build.counts } } as DatasetBuild));
  assert.notEqual(historyKey(1, build), historyKey(1, { ...build, status: "ready" }));
  assert.notEqual(historyKey(1, build), historyKey(1, { ...build, id: 4 }));
  assert.equal(historyKey(1, null), "1:0:");
});
