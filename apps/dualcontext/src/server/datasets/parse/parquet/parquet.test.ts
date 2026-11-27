import assert from "node:assert/strict";
import test from "node:test";
import { parquetWriteBuffer } from "hyparquet-writer";
import type { SourceFile } from "../../types.js";
import { records, tempFiles } from "../testing/index.js";
import { parquetRowCount } from "./index.js";
import { plainValue } from "./values.js";

function sample(rows: number, rowGroupSize: number): Uint8Array {
  return new Uint8Array(
    parquetWriteBuffer({
      columnData: [
        { name: "id", data: BigInt64Array.from({ length: rows }, (_, i) => BigInt(i)), type: "INT64" },
        { name: "title", data: Array.from({ length: rows }, (_, i) => `제목 ${i}`), type: "STRING" },
        { name: "score", data: Float64Array.from({ length: rows }, (_, i) => i / 2), type: "DOUBLE" }
      ],
      rowGroupSize
    })
  );
}

test("Parquet: 실제 파일을 행 그룹 단위로 읽고 bigint 는 number 로 옮긴다", async () => {
  const files = await tempFiles();
  try {
    const file = await files.write("d.parquet", sample(25, 10));
    const out = await records(file);
    assert.equal(out.length, 25);
    assert.deepEqual(out[0], { kind: "row", index: 0, values: { id: 0, title: "제목 0", score: 0 } });
    assert.deepEqual(out[24], { kind: "row", index: 24, values: { id: 24, title: "제목 24", score: 12 } });
    assert.equal(await parquetRowCount(file), 25);
  } finally {
    await files.done();
  }
});

test("Parquet: startIndex 앞의 행 그룹은 읽지 않는다(구간 읽기 범위로 확인)", async () => {
  const files = await tempFiles();
  try {
    const disk = await files.write("g.parquet", sample(3000, 1000));
    const ranges: [number, number][] = [];
    const watched: SourceFile = { ...disk, slice: (start, end, signal) => (ranges.push([start, end]), disk.slice(start, end, signal)) };
    const all = await records(watched);
    const fullRead = ranges.length;
    ranges.length = 0;
    const tail = await records(watched, 2500);
    assert.deepEqual(
      tail.map((r) => r.index),
      Array.from({ length: 500 }, (_, i) => 2500 + i)
    );
    assert.deepEqual(tail[0], all[2500]);
    assert.ok(ranges.length < fullRead, `resume read ${ranges.length} ranges, full read ${fullRead}`);
  } finally {
    await files.done();
  }
});

test("Parquet 값 정리: 큰 bigint 는 글, Date 는 ISO, 바이트는 base64, NaN 은 null", () => {
  assert.deepEqual(plainValue({ big: 2n ** 60n, small: 5n, at: new Date("2026-01-02T03:04:05Z"), raw: new Uint8Array([1, 2, 3]), nan: Number.NaN, list: [1n] }), {
    big: "1152921504606846976",
    small: 5,
    at: "2026-01-02T03:04:05.000Z",
    raw: "AQID",
    nan: null,
    list: [1]
  });
});
