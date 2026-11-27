import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { records, tempFiles } from "../testing/index.js";

test("CSV: 실제 파일을 행 단위로 읽는다(BOM · 따옴표 안 줄바꿈 · 한글 · 빈 줄 · 열 수가 다른 행)", async () => {
  const files = await tempFiles();
  try {
    const file = await files.write("qa.csv", "﻿id,질문,답변\r\n1,\"여러 줄\n질문\",\"쉼표, 포함\"\r\n\r\n2,짧은 질문,답\r\n3,모자란 열\r\n");
    const out = await records(file);
    assert.deepEqual(out, [
      { kind: "row", index: 0, values: { id: "1", 질문: "여러 줄\n질문", 답변: "쉼표, 포함" } },
      { kind: "row", index: 1, values: { id: "2", 질문: "짧은 질문", 답변: "답" } },
      { kind: "row", index: 2, values: { id: "3", 질문: "모자란 열" } }
    ]);
  } finally {
    await files.done();
  }
});

test("CSV: 빈 열 이름과 중복 열 이름은 결정적으로 바꾸고, .tsv 는 탭, .csv.gz 는 풀어서 읽는다", async () => {
  const files = await tempFiles();
  try {
    const dup = await records(await files.write("dup.csv", "a,,a\nx,y,z\n"));
    assert.deepEqual(dup[0], { kind: "row", index: 0, values: { a: "x", column_2: "y", a_2: "z" } });
    const tsv = await records(await files.write("t.tsv", "title\tbody\n제목\t본문, 쉼표 그대로\n"));
    assert.deepEqual(tsv[0]?.kind === "row" && tsv[0].values, { title: "제목", body: "본문, 쉼표 그대로" });
    const gz = await records(await files.write("z.csv.gz", gzipSync(Buffer.from("k,v\n1,하나\n2,둘\n"))));
    assert.equal(gz.length, 2);
    assert.deepEqual(gz[1]?.kind === "row" && gz[1].values, { k: "2", v: "둘" });
  } finally {
    await files.done();
  }
});

test("CSV: startIndex 앞의 행은 내놓지 않고 index 는 원래 순번을 유지한다", async () => {
  const files = await tempFiles();
  try {
    const file = await files.write("n.csv", "n\n0\n1\n2\n3\n");
    const out = await records(file, 2);
    assert.deepEqual(
      out.map((r) => r.index),
      [2, 3]
    );
  } finally {
    await files.done();
  }
});

test("CSV: 큰 파일도 중간에 멈추면 원본 스트림을 닫는다(미리보기 · 행 상한)", async () => {
  const files = await tempFiles();
  try {
    const rows = Array.from({ length: 50_000 }, (_, i) => `${i},${"본문".repeat(20)}`).join("\n");
    const file = await files.write("big.csv", `id,body\n${rows}\n`);
    const { parseFile } = await import("../index.js");
    let seen = 0;
    for await (const record of parseFile(file)) {
      seen = record.index;
      if (seen === 9) break;
    }
    assert.equal(seen, 9);
    // 닫혔으면 임시 폴더를 바로 지울 수 있다(윈도우는 열린 파일을 지우지 못한다).
  } finally {
    await files.done();
  }
});
