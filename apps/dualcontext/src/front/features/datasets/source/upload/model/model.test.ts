/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptedExtensions, formatBytes, formatOfName, uploadProblem, uploadTarget, withoutFile, withUploaded } from "./index";

test("확장자로 형식을 정한다(대소문자 무관)", () => {
  assert.equal(formatOfName("a.CSV"), "csv");
  assert.equal(formatOfName("notes.md"), "markdown");
  assert.equal(formatOfName("x.ndjson"), "jsonl");
  assert.equal(formatOfName("report.docx"), "docx");
  assert.equal(formatOfName("image.png"), null);
  assert.equal(formatOfName("README"), null);
  assert.ok(acceptedExtensions.includes(".parquet"));
});

test("올리기 전 검사: 형식 미지원 · 크기 초과", () => {
  assert.equal(uploadProblem({ name: "a.png", size: 1 }, 100), "unsupported");
  assert.equal(uploadProblem({ name: "a.csv", size: 101 }, 100), "too-large");
  assert.equal(uploadProblem({ name: "a.csv", size: 100 }, 100), null);
});

test("업로드 결과를 같은 업로드에 더하고, 다른 업로드면 새로 시작한다", () => {
  const first = withUploaded(null, "u1", "a.csv");
  assert.deepEqual(first, { kind: "upload", uploadId: "u1", files: ["a.csv"] });
  const second = withUploaded(first, "u1", "b.md");
  assert.deepEqual(second.files, ["a.csv", "b.md"]);
  assert.deepEqual(withUploaded(second, "u1", "b.md").files, ["a.csv", "b.md"]);
  assert.deepEqual(withUploaded(second, "u2", "c.txt").files, ["c.txt"]);
  assert.deepEqual(withoutFile(second, "a.csv").files, ["b.md"]);
});

test("크기 표기", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");
});

test("다음 파일을 더할 업로드: 목록에 파일이 있으면 같은 업로드, 비었으면(마지막 파일을 지워 서버 폴더도 없음) 새 업로드", () => {
  assert.equal(uploadTarget(null), undefined);
  assert.equal(uploadTarget({ kind: "upload", uploadId: "u1", files: ["a.md"] }), "u1");
  assert.equal(uploadTarget(withoutFile({ kind: "upload", uploadId: "u1", files: ["a.md"] }, "a.md")), undefined);
});
