import assert from "node:assert/strict";
import test from "node:test";
import { ParseError } from "../index.js";
import { memoryFile, records, tempFiles } from "../testing/index.js";
import { scanJsonRecords } from "./scanner.js";

async function scan(text: string, size = 3, max?: number): Promise<unknown[]> {
  async function* chunks() {
    for (let at = 0; at < text.length; at += size) yield text.slice(at, at + size);
  }
  const out: unknown[] = [];
  for await (const value of scanJsonRecords(chunks(), max)) out.push(value);
  return out;
}

test("JSON 스캐너: 최상위 배열을 원소 단위로 자른다(문자열 안 괄호 · 이스케이프 · 원시 값 · 중첩)", async () => {
  const text = ' [ {"a":"]},[\\"x"}, 3, "s,]", null, [1,[2]], {"n":{"m":[1,2]}} ] ';
  assert.deepEqual(await scan(text), [{ a: ']},["x' }, 3, "s,]", null, [1, [2]], { n: { m: [1, 2] } }]);
});

test("JSON 스캐너: 최상위 객체는 값이 배열인 첫 속성을 레코드로, 배열이 없으면 객체 하나", async () => {
  assert.deepEqual(await scan('{"version": 2, "meta": {"tags": ["x"]}, "data": [{"id": 1}, {"id": 2}], "rest": [9]}'), [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(await scan('{"only": "object", "n": 1}'), [{ only: "object", n: 1 }]);
  assert.deepEqual(await scan("[]"), []);
  assert.deepEqual(await scan("  "), []);
});

test("JSON 스캐너: 닫히지 않은 배열 · 원소 상한 초과는 오류", async () => {
  await assert.rejects(scan('[{"a":1}, {"b":'), /unexpected end/);
  await assert.rejects(scan(`[{"a":"${"x".repeat(100)}"}]`, 7, 50), /larger than 50/);
});

test("JSON: 실제 파일(객체 배열 · data 속성 · 한글)을 행으로 읽는다", async () => {
  const files = await tempFiles();
  try {
    const array = await files.write("a.json", JSON.stringify([{ 제목: "하나", 본문: "첫 글" }, { 제목: "둘", 본문: "둘째 글" }], null, 2));
    assert.deepEqual(await records(array), [
      { kind: "row", index: 0, values: { 제목: "하나", 본문: "첫 글" } },
      { kind: "row", index: 1, values: { 제목: "둘", 본문: "둘째 글" } }
    ]);
    const wrapped = await files.write("w.json", JSON.stringify({ data: [{ q: 1 }, "x"] }));
    assert.deepEqual(await records(wrapped, 1), [{ kind: "row", index: 1, values: { value: "x" } }]);
  } finally {
    await files.done();
  }
});

test("JSON: 깨진 원소는 ParseError", async () => {
  await assert.rejects(records(memoryFile("b.json", "[{a:1}]", "json")), ParseError);
});
