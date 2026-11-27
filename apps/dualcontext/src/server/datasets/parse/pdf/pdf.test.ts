import assert from "node:assert/strict";
import test from "node:test";
import { ParseError } from "../index.js";
import { pdfFile, records, tempFiles } from "../testing/index.js";

test("PDF: 실제 파일의 쪽 글을 빈 줄로 이어 문서 하나로, 제목은 문서 정보 Title", async () => {
  const files = await tempFiles();
  try {
    const file = await files.write("report.pdf", pdfFile([["Quarterly report", "Revenue grew (12%)."], ["Second page text"]], "Annual Summary"));
    const out = await records(file);
    assert.equal(out.length, 1);
    const doc = out[0];
    assert.ok(doc?.kind === "document");
    assert.equal(doc.title, "Annual Summary");
    assert.equal(doc.markdown, false);
    assert.match(doc.text, /Quarterly report/);
    assert.match(doc.text, /Revenue grew \(12%\)\./);
    assert.match(doc.text, /Quarterly report[\s\S]*\n\nSecond page text/);
  } finally {
    await files.done();
  }
});

test("PDF: 글이 없는 PDF 와 깨진 파일은 ParseError, Title 이 없으면 null", async () => {
  const files = await tempFiles();
  try {
    await assert.rejects(records(await files.write("blank.pdf", pdfFile([[]]))), (error: unknown) => error instanceof ParseError && /no extractable text/.test(error.message));
    await assert.rejects(records(await files.write("broken.pdf", "%PDF-1.4\nnot really")), ParseError);
    const untitled = await records(await files.write("u.pdf", pdfFile([["Only text"]])));
    assert.equal(untitled[0]?.kind === "document" && untitled[0].title, null);
  } finally {
    await files.done();
  }
});
