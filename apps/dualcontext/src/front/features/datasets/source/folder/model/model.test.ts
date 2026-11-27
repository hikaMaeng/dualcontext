/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { breadcrumbs, globLines, globText, parentPath } from "./index";

test("상위 폴더 경로", () => {
  assert.equal(parentPath("workspace/p/docs"), "workspace/p");
  assert.equal(parentPath("workspace"), "");
  assert.equal(parentPath(""), "");
});

test("경로 조각은 각 단계까지의 경로를 갖는다", () => {
  assert.deepEqual(breadcrumbs("workspace/p"), [{ name: "workspace", path: "workspace" }, { name: "p", path: "workspace/p" }]);
  assert.deepEqual(breadcrumbs(""), []);
});

test("glob 은 줄 · 쉼표로 나누고 빈 항목을 버린다", () => {
  assert.deepEqual(globLines("**/*.md\n, drafts/**\n\n"), ["**/*.md", "drafts/**"]);
  assert.equal(globText(["a", "b"]), "a\nb");
});
