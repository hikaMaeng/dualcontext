import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { formatOf, isTabular, ParseError } from "./index.js";
import { records, tempFiles } from "./testing/index.js";

test("formatOf: 확장자(대소문자 무관)로 형식을 정하고 순차 형식만 .gz 를 허용한다", () => {
  assert.equal(formatOf("a.CSV"), "csv");
  assert.equal(formatOf("dir/a.tsv"), "csv");
  assert.equal(formatOf("x.ndjson"), "jsonl");
  assert.equal(formatOf("x.jsonl.gz"), "jsonl");
  assert.equal(formatOf("README.markdown"), "markdown");
  assert.equal(formatOf("a.txt"), "text");
  assert.equal(formatOf("train-00000-of-00001.parquet"), "parquet");
  assert.equal(formatOf("a.pdf"), "pdf");
  assert.equal(formatOf("a.docx"), "docx");
  assert.equal(formatOf("a.parquet.gz"), null);
  assert.equal(formatOf("a.doc"), null);
  assert.equal(formatOf(".md"), null);
  assert.equal(formatOf("dir/.txt"), null);
  assert.equal(formatOf("noext"), null);
});

test("isTabular: csv · jsonl · json · parquet 만 매핑 대상", () => {
  assert.deepEqual(
    (["csv", "jsonl", "json", "parquet", "markdown", "text", "pdf", "docx"] as const).filter(isTabular),
    ["csv", "jsonl", "json", "parquet"]
  );
});

test("parseFile: 깨진 gzip 은 형식 오류(ParseError)다", async () => {
  const files = await tempFiles();
  try {
    await assert.rejects(records(await files.write("x.txt.gz", "not gzip at all")), ParseError);
    const ok = await records(await files.write("y.md.gz", gzipSync(Buffer.from("# 압축\n본문"))));
    assert.equal(ok[0]?.kind === "document" && ok[0].title, "압축");
  } finally {
    await files.done();
  }
});
