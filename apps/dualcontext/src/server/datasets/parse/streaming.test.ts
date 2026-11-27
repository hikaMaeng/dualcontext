// 스트리밍 성질 시험: 큰 실제 파일에서 첫 레코드가 나올 때까지 읽은 바이트가 파일 크기보다 훨씬 작아야 한다(파일을 통째로 올리지 않는다).
// 메모리 측정(heap)은 GC 시점에 따라 흔들려 판정에 쓰지 않고, 읽은 바이트라는 결정적인 양으로 판정한다.
import assert from "node:assert/strict";
import { createWriteStream } from "node:fs";
import { once } from "node:events";
import path from "node:path";
import test from "node:test";
import { parquetWriteBuffer } from "hyparquet-writer";
import { localFile } from "../sources/local/index.js";
import type { SourceFile } from "../types.js";
import { parseFile } from "./index.js";
import { tempFiles } from "./testing/index.js";

const targetBytes = 24 * 1024 * 1024;

/** 줄 만들기 함수로 targetBytes 넘게 디스크에 쓴다(쓰기도 조각 단위). */
async function writeLarge(dir: string, name: string, head: string, line: (i: number) => string, tail = ""): Promise<number> {
  const out = createWriteStream(path.join(dir, name));
  let written = 0;
  const put = async (text: string) => {
    written += Buffer.byteLength(text);
    if (!out.write(text)) await once(out, "drain");
  };
  await put(head);
  for (let i = 0; written < targetBytes; i += 1) await put(line(i));
  await put(tail);
  out.end();
  await once(out, "finish");
  return written;
}

/** 첫 레코드가 나온 시점까지 stream · slice 로 읽은 바이트. */
async function bytesBeforeFirst(file: SourceFile): Promise<{ read: number; size: number }> {
  let read = 0;
  const watched: SourceFile = {
    ...file,
    stream: async function* (signal) {
      for await (const chunk of file.stream(signal)) {
        read += chunk.byteLength;
        yield chunk;
      }
    },
    slice: async (start, end, signal) => {
      read += end - start;
      return file.slice(start, end, signal);
    }
  };
  for await (const _ of parseFile(watched)) break;
  return { read, size: file.size };
}

test("스트리밍: 24MB 넘는 CSV · JSONL · JSON · TXT · MD 실제 파일에서 첫 레코드 전 읽은 양이 4MB 미만", async (t) => {
  const files = await tempFiles();
  try {
    const body = "가나다라 마바사 아자차카 타파하 ".repeat(8);
    const cases: [string, string, (i: number) => string, string?][] = [
      ["big.csv", "id,body\n", (i) => `${i},"${body}"\n`],
      ["big.jsonl", "", (i) => `${JSON.stringify({ id: i, body })}\n`],
      ["big.json", "[", (i) => `${i === 0 ? "" : ","}${JSON.stringify({ id: i, body })}`, "]"],
      ["big.txt", "", (i) => `문단 ${i} ${body}\n\n`],
      ["big.md", "", (i) => `## 절 ${i}\n\n${body}\n\n`]
    ];
    for (const [name, head, line, tail] of cases) {
      const size = await writeLarge(files.dir, name, head, line, tail);
      const { read } = await bytesBeforeFirst(localFile(path.join(files.dir, name), name, size));
      t.diagnostic(`${name}: read ${read} of ${size} bytes before the first record`);
      assert.ok(size > targetBytes, `${name} size ${size}`);
      assert.ok(read < 4 * 1024 * 1024, `${name}: read ${read} of ${size} bytes before the first record`);
    }
  } finally {
    await files.done();
  }
});

test("스트리밍: Parquet 은 첫 행 그룹만 구간 읽기한다(여러 행 그룹 파일)", async (t) => {
  const files = await tempFiles();
  try {
    const rows = 200_000;
    const bytes = new Uint8Array(
      parquetWriteBuffer({
        columnData: [
          { name: "id", data: Int32Array.from({ length: rows }, (_, i) => i), type: "INT32" },
          { name: "body", data: Array.from({ length: rows }, (_, i) => `본문 ${i} ${"x".repeat(60)}`), type: "STRING" }
        ],
        rowGroupSize: 10_000,
        codec: "UNCOMPRESSED"
      })
    );
    const file = await files.write("big.parquet", bytes);
    const { read, size } = await bytesBeforeFirst(file);
    t.diagnostic(`big.parquet: read ${read} of ${size} bytes before the first row`);
    assert.ok(size > 10 * 1024 * 1024, `parquet size ${size}`);
    assert.ok(read < size / 5, `read ${read} of ${size} bytes before the first row`);
  } finally {
    await files.done();
  }
});
