import assert from "node:assert/strict";
import test from "node:test";
import { ParseError, parseFile } from "../index.js";
import { memoryFile, records, tempFiles } from "../testing/index.js";

test("JSONL: 실제 파일의 한 줄 = 한 행, 빈 줄은 건너뛰고 원시 값 · 배열은 { value }", async () => {
  const files = await tempFiles();
  try {
    const file = await files.write("d.jsonl", '{"q":"질문 1","a":"답 1"}\r\n\n{"q":"질문 2","a":{"nested":true}}\n"글 하나"\n[1,2]');
    assert.deepEqual(await records(file), [
      { kind: "row", index: 0, values: { q: "질문 1", a: "답 1" } },
      { kind: "row", index: 1, values: { q: "질문 2", a: { nested: true } } },
      { kind: "row", index: 2, values: { value: "글 하나" } },
      { kind: "row", index: 3, values: { value: [1, 2] } }
    ]);
  } finally {
    await files.done();
  }
});

test("JSONL: 조각 경계가 한글 글자 중간에 걸려도 글이 깨지지 않는다", async () => {
  const text = '{"t":"가나다라마바사아자차카타파하"}\n{"t":"두번째"}\n';
  const out = await records(memoryFile("m.jsonl", text, "jsonl", 1));
  assert.deepEqual(
    out.map((r) => r.kind === "row" && r.values.t),
    ["가나다라마바사아자차카타파하", "두번째"]
  );
});

test("JSONL: 깨진 줄은 줄 번호와 함께 ParseError(입출력 오류는 그대로)", async () => {
  await assert.rejects(records(memoryFile("bad.jsonl", '{"a":1}\n{broken\n', "jsonl")), (error: unknown) => error instanceof ParseError && /line 2/.test(error.message));
  const failing = { ...memoryFile("io.jsonl", "", "jsonl"), stream: async function* (): AsyncGenerator<Uint8Array> { throw new Error("disk gone"); } };
  await assert.rejects(
    (async () => {
      for await (const _ of parseFile(failing)) void _;
    })(),
    (error: unknown) => !(error instanceof ParseError) && (error as Error).message === "disk gone"
  );
});
