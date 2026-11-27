import assert from "node:assert/strict";
import test from "node:test";
import { records, tempFiles } from "../testing/index.js";
import { cutPoint, textParts } from "./parts.js";

async function parts(text: string, markdown: boolean, partChars: number): Promise<string[]> {
  async function* chunks() {
    for (let at = 0; at < text.length; at += 5) yield text.slice(at, at + 5);
  }
  const out: string[] = [];
  for await (const part of textParts(chunks(), markdown, partChars)) out.push(part);
  return out;
}

test("TXT: 실제 파일 하나 = 문서 하나(BOM 제거, 제목 없음)", async () => {
  const files = await tempFiles();
  try {
    const file = await files.write("note.txt", "﻿첫 문단입니다.\n\n둘째 문단.\n");
    assert.deepEqual(await records(file), [{ kind: "document", index: 0, text: "첫 문단입니다.\n\n둘째 문단.\n", title: null, markdown: false }]);
    assert.deepEqual(await records(await files.write("empty.txt", "\n  \n")), []);
  } finally {
    await files.done();
  }
});

test("글 부분 나누기: 원문을 잃지 않고(이어 붙이면 원문) 빈 줄에서 자르며 같은 입력이면 같은 경계", async () => {
  const text = Array.from({ length: 40 }, (_, i) => `문단 ${i} ${"가".repeat(i % 7)}`).join("\n\n");
  const first = await parts(text, false, 60);
  assert.ok(first.length > 3);
  assert.equal(first.join(""), text);
  for (const part of first.slice(0, -1)) {
    assert.ok(part.length <= 60);
    assert.ok(part.endsWith("\n\n"), JSON.stringify(part));
  }
  assert.deepEqual(await parts(text, false, 60), first);
});

test("마크다운 부분 나누기: 코드 펜스 안의 제목 · 빈 줄에서는 자르지 않고 펜스 밖 제목 줄을 먼저 고른다", async () => {
  const fenced = "# A\n\n```\n# not heading\n\nstill code\n```\n" + "x".repeat(10) + "\n# B\nbody";
  assert.equal(fenced.slice(cutPoint(fenced, 60, true)).startsWith("# B"), true);
  // 펜스 안의 빈 줄 · 제목뿐이면 펜스 밖 줄바꿈을 고른다.
  const onlyFence = "intro line\n```\n# x\n\ny\n```\n" + "z".repeat(5);
  const cut = cutPoint(onlyFence, 30, true);
  assert.equal(onlyFence.slice(0, cut), "intro line\n```\n# x\n\ny\n```\n");
  // 줄바꿈이 없으면 글자 위치에서 자르되 서로게이트 쌍을 가르지 않는다.
  const emoji = "a".repeat(9) + "😀" + "b".repeat(10);
  assert.equal(cutPoint(emoji, 10, false), 9);
});
