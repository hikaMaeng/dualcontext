import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { memoryFile } from "../testing/index.js";
import { gunzipLimit, gunzipMaxBytes, gunzipMinBytes, gunzipped, splitLines } from "./index.js";

async function* from(chunks: string[]): AsyncGenerator<string> {
  for (const chunk of chunks) yield chunk;
}

async function lines(chunks: string[], maxChars?: number): Promise<string[]> {
  const out: string[] = [];
  for await (const line of splitLines(from(chunks), maxChars)) out.push(line);
  return out;
}

test("splitLines: 조각 경계에 걸친 줄 · CRLF · 빈 줄 · 끝 줄바꿈 없음을 예전과 같이 나눈다", async () => {
  assert.deepEqual(await lines(["ab", "c\nd", "e\r", "\n\nf"]), ["abc", "de", "", "f"]);
  assert.deepEqual(await lines(["a\r\n", "\r\n"]), ["a", ""]);
  assert.deepEqual(await lines(["a\n"]), ["a"]);
  assert.deepEqual(await lines(["a", "\r"]), ["a"]);
  assert.deepEqual(await lines(["\r"]), [""]);
  assert.deepEqual(await lines([""]), []);
  assert.deepEqual(await lines(["x\ny", "", "z"]), ["x", "yz"]);
});

test("splitLines: 끝나지 않은 줄이 상한을 넘으면 오류", async () => {
  await assert.rejects(lines(["aaaa", "aaaa"], 6), /line longer than 6/);
  assert.deepEqual(await lines(["aaa\n", "aaa"], 6), ["aaa", "aaa"]);
});

test("splitLines: 긴 줄은 길이에 비례하는 시간에 끝난다(조각 64K, 8M 대 32M 글자)", async () => {
  const run = async (chars: number) => {
    const chunk = "a".repeat(64 * 1024);
    const started = performance.now();
    let total = 0;
    async function* source() {
      for (let sent = 0; sent < chars; sent += chunk.length) yield chunk;
      yield "\n";
    }
    for await (const line of splitLines(source())) total += line.length;
    assert.equal(total, chars);
    return performance.now() - started;
  };
  const small = await run(8 * 1024 * 1024);
  const large = await run(32 * 1024 * 1024);
  // 제곱 비용이면 4배 길이에 약 16배가 든다. 선형이면 약 4배. 시험 기계의 흔들림을 넉넉히 보고 10배 · 5초를 경계로 둔다.
  assert.ok(large < 5_000, `32M 글자 ${Math.round(large)}ms`);
  assert.ok(large < Math.max(small, 20) * 10, `8M ${Math.round(small)}ms → 32M ${Math.round(large)}ms`);
});

test("gunzip 상한: 압축본의 100배(64MB~2GB), 크기를 모르면 2GB, 넘으면 해제 중에 오류", async () => {
  assert.equal(gunzipLimit(1), gunzipMinBytes);
  assert.equal(gunzipLimit(10 * 1024 * 1024), 1000 * 1024 * 1024);
  assert.equal(gunzipLimit(100 * 1024 * 1024), gunzipMaxBytes);
  assert.equal(gunzipLimit(0), gunzipMaxBytes);
  const packed = gzipSync(Buffer.from("x\n".repeat(10_000)));
  const file = memoryFile("a.jsonl.gz", packed, "jsonl", 1024);
  let read = 0;
  for await (const chunk of gunzipped(file, 20_000).stream()) read += chunk.byteLength;
  assert.equal(read, 20_000);
  await assert.rejects(async () => {
    for await (const _ of gunzipped(file, 19_999).stream()) {
      // 끝까지 읽는다
    }
  }, /gzip expands to more than 19999 bytes/);
});
