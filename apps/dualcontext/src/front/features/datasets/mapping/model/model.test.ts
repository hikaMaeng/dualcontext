/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { appendColumn, templateColumns, unknownColumns } from "./index";

test("템플릿의 열 이름을 나온 순서대로 중복 없이 읽는다", () => {
  assert.deepEqual(templateColumns("{question}\n{answer} ({question})"), ["question", "answer"]);
  assert.deepEqual(templateColumns("고정 글"), []);
});

test("미리보기 열에 없는 열 이름을 찾고, 열 목록을 모르면 검사하지 않는다", () => {
  const mapping = { title: "{q}", body: "{q}\n{a}", embedText: "", sourceId: "{idx}" };
  assert.deepEqual(unknownColumns(mapping, ["q", "a"]), ["idx"]);
  assert.deepEqual(unknownColumns(mapping, []), []);
});

test("열을 붙이면 빈 칸은 그 열만, 글이 있으면 줄을 바꿔 붙인다", () => {
  assert.equal(appendColumn("", "q"), "{q}");
  assert.equal(appendColumn("{q}", "a"), "{q}\n{a}");
});
