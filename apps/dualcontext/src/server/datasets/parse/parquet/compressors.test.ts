import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { parquetWriteBuffer } from "hyparquet-writer";
import { records, tempFiles } from "../testing/index.js";
import { limitedCompressors, ParquetLimitExceeded } from "./compressors.js";
import { createParquetParser } from "./index.js";

/** GZIP · 페이지 하나에 글 열을 몰아넣은 파일(재현 r5 의 축소판). */
function gzipOnePage(rows: number): Uint8Array {
  const pad = "a".repeat(990);
  return new Uint8Array(
    parquetWriteBuffer({
      columnData: [{ name: "text", data: Array.from({ length: rows }, (_, i) => `${pad}${String(i).padStart(10, "0")}`), type: "STRING" }],
      codec: "GZIP",
      compressors: { GZIP: (bytes: Uint8Array) => gzipSync(bytes, { level: 9 }) },
      rowGroupSize: rows,
      pageSize: 2 ** 31 - 1,
      dictionarySize: 1024
    })
  );
}

async function collect(parser: ReturnType<typeof createParquetParser>, bytes: Uint8Array): Promise<number> {
  const files = await tempFiles();
  try {
    const file = await files.write("d.parquet", bytes);
    let n = 0;
    for await (const _ of parser(file)) n += 1;
    return n;
  } finally {
    await files.done();
  }
}

test("Parquet 상한: 기본 상한 안의 GZIP 파일은 그대로 읽는다(파서 진입점 경유)", async () => {
  const files = await tempFiles();
  try {
    const out = await records(await files.write("ok.parquet", gzipOnePage(2_000)));
    assert.equal(out.length, 2_000);
  } finally {
    await files.done();
  }
});

test("Parquet 상한: 페이지 하나가 페이지 상한을 넘게 선언되면 버퍼를 만들기 전에 거부", async () => {
  const bytes = gzipOnePage(2_000);
  assert.ok(bytes.byteLength < 100_000, `압축본은 작다(${bytes.byteLength}B, 비압축 약 2MB)`);
  await assert.rejects(collect(createParquetParser({ maxPageBytes: 1024 * 1024, maxBatchBytes: 64 * 1024 * 1024 }), bytes), ParquetLimitExceeded);
});

test("Parquet 상한: 한 덩어리에서 푼 합이 상한을 넘으면 거부, 선언보다 길게 풀리면 거부", () => {
  const codecs = limitedCompressors({ maxPageBytes: 100, maxBatchBytes: 150 });
  const gzip = (text: string) => new Uint8Array(gzipSync(Buffer.from(text)));
  assert.equal(codecs.GZIP?.(gzip("x".repeat(100)), 100).length, 100);
  assert.throws(() => codecs.GZIP?.(gzip("x".repeat(100)), 100), /expands to more than 150/);
  assert.throws(() => limitedCompressors({ maxPageBytes: 100, maxBatchBytes: 1000 }).GZIP?.(gzip("x"), 101), /declares 101/);
  assert.throws(() => limitedCompressors({ maxPageBytes: 100, maxBatchBytes: 1000 }).GZIP?.(gzip("x"), -1), /declares -1/);
});
