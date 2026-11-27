import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { ParseError } from "../index.js";
import { pdfFile, records, tempFiles } from "../testing/index.js";
import { checkPdfStreams, PdfRejected, pdfFlateMaxBytes, streamRanges } from "./scan.js";

/** 쪽 하나의 내용 스트림을 FlateDecode 로 contentBytes 만큼 부풀린 PDF(재현 r6 과 같은 모양). extra 는 스트림 사전에 덧붙일 글. */
function inflatedPdf(contentBytes: number, extra = ""): Uint8Array {
  const text = "BT /F1 12 Tf 10 10 Td (aaaa) Tj ET\n";
  const content = deflateSync(Buffer.from(text.repeat(Math.ceil(contentBytes / text.length))), { level: 9 });
  const head = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>\nendobj\n" +
      `4 0 obj\n<< /Length ${content.length} /Filter /FlateDecode${extra} >>\nstream\n`,
    "latin1"
  );
  return new Uint8Array(Buffer.concat([head, content, Buffer.from("\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1")]));
}

test("PDF 스트림 검사: 정상 PDF 는 통과한다(압축 없는 스트림은 센 만큼만)", async () => {
  const result = await checkPdfStreams(pdfFile([["hello"], ["world"]]));
  assert.ok(result.streams >= 2);
  assert.ok(result.bytes <= pdfFlateMaxBytes);
});

test("PDF 스트림 검사: 스트림 구간은 stream 줄바꿈 뒤부터 endstream 앞까지(CRLF 포함), endstream 은 시작으로 세지 않는다", () => {
  const bytes = new Uint8Array(Buffer.from("1 0 obj<<>>stream\r\nABC\r\nendstream\n2 0 obj<<>>stream\nXY\nendstream", "latin1"));
  const text = Buffer.from(bytes);
  assert.deepEqual(
    streamRanges(bytes).map((range) => text.subarray(range.start, range.end).toString("latin1")),
    ["ABC\r\n", "XY\n"]
  );
});

test("PDF 스트림 검사: 내용 스트림이 상한을 넘게 풀리면 거부, /Subtype /Image 를 붙여도 같다, 파서는 ParseError", async () => {
  const limit = 4 * 1024 * 1024;
  await assert.rejects(checkPdfStreams(inflatedPdf(limit + 1024), limit), PdfRejected);
  await assert.rejects(checkPdfStreams(inflatedPdf(limit + 1024, " /Subtype /Image /Width 1 /Height 1"), limit), PdfRejected);
  assert.ok((await checkPdfStreams(inflatedPdf(limit - 1024), limit)).bytes < limit);
  const bomb = inflatedPdf(pdfFlateMaxBytes + 1024 * 1024);
  assert.ok(bomb.byteLength < 1_000_000, `압축본은 작다(${bomb.byteLength}B)`);
  const files = await tempFiles();
  try {
    const started = Date.now();
    await assert.rejects(records(await files.write("bomb.pdf", bomb)), (error: unknown) => error instanceof ParseError && /expand to more than/.test(error.message));
    assert.ok(Date.now() - started < 20_000, "pdf.js 로 넘기지 않고 끝난다");
  } finally {
    await files.done();
  }
});
