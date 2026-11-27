import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultChunkOptions } from "../chunk/index.js";
import { fakeCounter } from "../testing/index.js";
import type { ChunkOptions } from "../types/index.js";
import { chunkMarkdown } from "./index.js";
import { frontMatterEnd } from "./sections.js";

const options: ChunkOptions = { ...defaultChunkOptions, method: "markdown", overlapTokens: 0 };
const doc = ["---", "title: 문서", "---", "# 개요", "소개 문단.", "", "## 설치", "```sh", "# 제목 아님", "npm install", "```", "끝.", ""].join("\n");

test("front matter 를 버리고 제목에서 끊으며 펜스 안의 # 는 제목이 아니다", () => {
  const { chunks } = chunkMarkdown(doc, options, fakeCounter);
  assert.deepEqual(
    chunks.map((chunk) => [chunk.text, chunk.headings]),
    [
      ["# 개요\n소개 문단.", ["개요"]],
      ["# 개요\n\n## 설치\n```sh\n# 제목 아님\nnpm install\n```\n끝.", ["개요", "설치"]]
    ]
  );
  assert.equal(chunks[0].start, frontMatterEnd(doc));
  assert.equal(doc.slice(chunks[1].start, chunks[1].end), "## 설치\n```sh\n# 제목 아님\nnpm install\n```\n끝.");
});

test("stripFrontMatter=false 면 front matter 가 첫 청크에 남고, headingPrefix=false 면 경로를 붙이지 않는다", () => {
  const { chunks } = chunkMarkdown(doc, { ...options, stripFrontMatter: false, headingPrefix: false }, fakeCounter);
  assert.ok(chunks[0].text.startsWith("---\ntitle: 문서\n---"));
  assert.equal(chunks[0].start, 0);
  assert.ok(chunks.every((chunk) => chunk.text === doc.slice(chunk.start, chunk.end)));
});

test("긴 절의 두 번째 청크부터는 제목 경로 전체를 붙이고 그 토큰도 한도에 넣는다", () => {
  const body = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} explains vector search.`).join("\n\n");
  const text = `# Guide\n\n## Search\n\n${body}\n`;
  const { chunks } = chunkMarkdown(text, { ...options, maxTokens: 40 }, fakeCounter);
  assert.ok(chunks.length > 3);
  assert.ok(chunks[1].text.startsWith("# Guide\n\n## Search"));
  for (const chunk of chunks.slice(2)) {
    assert.ok(chunk.text.startsWith("# Guide > ## Search\n\nParagraph"), chunk.text);
    assert.ok(chunk.tokens <= 40);
    assert.deepEqual(chunk.headings, ["Guide", "Search"]);
  }
});

test("한도 안의 펜스는 길어도 한 청크에 남고, 한도를 넘는 펜스만 줄 단위로 나뉜다", () => {
  const fence = ["```py", ...Array.from({ length: 12 }, (_, i) => `x${i} = ${i}`), "```"].join("\n");
  const text = `# Code\n\nIntro sentence here.\n\n${fence}\n\nAfter.\n`;
  const fits = chunkMarkdown(text, { ...options, maxTokens: 120 }, fakeCounter).chunks;
  assert.ok(fits.some((chunk) => chunk.text.includes(fence)));
  const tight = chunkMarkdown(text, { ...options, maxTokens: 24 }, fakeCounter).chunks;
  assert.ok(tight.length > 3);
  assert.ok(tight.every((chunk) => chunk.tokens <= 24));
});

test("제목 경로가 한도의 절반을 넘으면 그 절은 경로를 붙이지 않는다", () => {
  const text = `# ${"very long heading words ".repeat(10)}\n\n${"Body sentence goes here. ".repeat(20)}`;
  const { chunks } = chunkMarkdown(text, { ...options, maxTokens: 32 }, fakeCounter);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) assert.equal(chunk.text, text.slice(chunk.start, chunk.end));
});
