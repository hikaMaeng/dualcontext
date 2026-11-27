/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HfSplitsResponse } from "dualcontext_domain/common";
import { accessBlocked, isRepoId, pickSplit, sourceForRepo, splitRows, splitsKey } from "./index";

const splits: HfSplitsResponse = {
  dataset: "o/n",
  revision: "abc",
  access: "public",
  gated: false,
  license: null,
  parquet: true,
  configs: [
    { config: "en", splits: [{ split: "validation", rows: 10 }, { split: "train", rows: 100 }] },
    { config: "ko", splits: [{ split: "test", rows: 5 }] }
  ]
};

test("저장소 이름은 owner/name 형태만", () => {
  assert.equal(isRepoId("squad/v2"), true);
  assert.equal(isRepoId("HuggingFaceFW/fineweb-edu"), true);
  assert.equal(isRepoId("squad"), false);
  assert.equal(isRepoId("a/b/c"), false);
});

test("하위 집합 · 분할: 원하는 값 → default · train → 첫 항목 순으로 고른다", () => {
  assert.deepEqual(pickSplit(splits), { config: "en", split: "train" });
  assert.deepEqual(pickSplit(splits, "ko"), { config: "ko", split: "test" });
  assert.deepEqual(pickSplit(splits, "en", "validation"), { config: "en", split: "validation" });
  assert.deepEqual(pickSplit(splits, "en", "nope"), { config: "en", split: "train" });
  assert.deepEqual(pickSplit({ ...splits, configs: [] }), { config: "", split: "" });
});

test("고른 분할의 행 수", () => {
  assert.equal(splitRows(splits, "en", "train"), 100);
  assert.equal(splitRows(splits, "xx", "train"), null);
});

test("저장소를 바꾸면 하위 집합 · 분할을 비우고 행 상한은 이어 간다", () => {
  const previous = { kind: "huggingface" as const, repo: "a/b", config: "en", split: "train", maxRows: 500 };
  assert.equal(sourceForRepo(previous, "a/b"), previous);
  assert.deepEqual(sourceForRepo(previous, "c/d"), { kind: "huggingface", repo: "c/d", config: "", split: "", maxRows: 500 });
  assert.deepEqual(sourceForRepo(null, "c/d"), { kind: "huggingface", repo: "c/d", config: "", split: "", maxRows: null });
});

test("승인 대기 · 권한 없음은 적재가 막힌다", () => {
  assert.equal(accessBlocked("public"), false);
  assert.equal(accessBlocked("granted"), false);
  assert.equal(accessBlocked("pending"), true);
  assert.equal(accessBlocked("none"), true);
});

test("분할 목록 키는 저장소와 고정 revision 을 함께 쓴다", () => {
  assert.equal(splitsKey("a/b", undefined), "a/b@");
  assert.notEqual(splitsKey("a/b", "sha1"), splitsKey("a/b", undefined));
});
