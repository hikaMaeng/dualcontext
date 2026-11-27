import assert from "node:assert/strict";
import { test } from "node:test";
import { datasetChunkingDefaults, type DatasetChunking } from "dualcontext_domain/common";
import { tokenCounter } from "../../tokens/counter/index.js";
import type { DatasetDocument } from "../types.js";
import { chunkDocument, tokenStats } from "./index.js";

const counter = tokenCounter();
const noPrefix = { documentPrefix: "", inputLimit: null };

function doc(body: string, extra: Partial<DatasetDocument> = {}): DatasetDocument {
  return { docId: "d1", sourceId: "s1", title: "제목", body, embedText: "", markdown: false, tabular: false, contentHash: "h", ...extra };
}

/** 고정 씨앗 마크다운(제목 · 문단 · 펜스 · 표 · 이모지 · 조합형 한글). */
function sampleMarkdown(seed: number, sections: number): string {
  let state = seed;
  const next = (limit: number) => (state = (state * 48271) % 2147483647) % limit;
  const words = ["데이터", "청킹", "토큰", "router", "vector", "embedding", "검색은", "문서를", "😀", "👍🏽", "é", "각", "漢字"];
  const sentence = () => Array.from({ length: 4 + next(12) }, () => words[next(words.length)]).join(" ") + ". ";
  const out: string[] = [];
  for (let i = 0; i < sections; i++) {
    out.push(`${"#".repeat(1 + next(3))} 절 ${i}\n\n`);
    for (let p = next(4); p >= 0; p--) out.push(Array.from({ length: 1 + next(6) }, sentence).join("") + "\n\n");
    if (next(4) === 0) out.push("```js\n# 제목 아님\nconst v = [1, 2, 3];\n```\n\n");
    if (next(4) === 0) out.push("| 키 | 값 |\n| --- | --- |\n| 토큰 | 512 |\n| 겹침 | 64 |\n\n");
  }
  return out.join("");
}

test("내장 Qwen3.5 카운터: 모든 청크 ≤ 한도, 원문 보존, 결정적(방식 4가지)", async () => {
  const body = sampleMarkdown(5, 40);
  for (const method of ["token", "recursive", "markdown", "none"] as const) {
    const chunking: DatasetChunking = { ...datasetChunkingDefaults, method, maxTokens: 128, overlapTokens: 16 };
    const result = await chunkDocument(doc(body, { markdown: true }), chunking, noPrefix, counter);
    assert.deepEqual(await chunkDocument(doc(body, { markdown: true }), chunking, noPrefix, counter), result, method);
    result.chunks.forEach((chunk, index) => {
      assert.equal(chunk.chunkIndex, index);
      assert.equal(chunk.tokenCount, counter.count(chunk.embedText));
      assert.equal(chunk.body, chunk.embedText);
      assert.equal(chunk.docId, "d1");
      assert.equal(chunk.title, "제목");
      if (method !== "none") assert.ok(chunk.tokenCount <= 128, `${method} chunk ${index}: ${chunk.tokenCount}`);
      if (method !== "markdown") assert.ok(body.includes(chunk.body), `${method} chunk ${index} is a source range`);
    });
    if (method === "none") assert.equal(result.oversized, 1);
    else assert.ok(result.chunks.length > 5);
  }
});

test("markdown 방식은 마크다운 문서가 아니면 recursive 로 처리한다(제목 경로를 붙이지 않는다)", async () => {
  const body = "# 개요\n\n" + "문장이 이어진다. ".repeat(80);
  const chunking: DatasetChunking = { ...datasetChunkingDefaults, method: "markdown", maxTokens: 40, overlapTokens: 0 };
  const plain = await chunkDocument(doc(body), chunking, noPrefix, counter);
  const markdown = await chunkDocument(doc(body, { markdown: true }), chunking, noPrefix, counter);
  assert.ok(plain.chunks.slice(1).every((chunk) => !chunk.body.startsWith("# 개요")));
  assert.ok(markdown.chunks.slice(1).every((chunk) => chunk.body.startsWith("# 개요\n\n")));
});

test("문서 접두 문구와 입력 한도: 접두 + 청크 ≤ min(maxTokens, inputLimit)", async () => {
  const body = sampleMarkdown(9, 20);
  const prefix = "search_document: ";
  for (const [maxTokens, inputLimit] of [[256, 64], [64, null], [64, 512]] as const) {
    const limit = Math.min(maxTokens, inputLimit ?? Infinity);
    const { chunks } = await chunkDocument(doc(body), { ...datasetChunkingDefaults, maxTokens, overlapTokens: 8 }, { documentPrefix: prefix, inputLimit }, counter);
    assert.ok(chunks.length > 3);
    for (const chunk of chunks) assert.ok(counter.count(prefix + chunk.embedText) <= limit, `${maxTokens}/${inputLimit}: ${counter.count(prefix + chunk.embedText)}`);
  }
  // none: 접두를 붙여 한도를 넘는지로 oversized 를 센다.
  const row = "짧은 행 하나에 낱말이 몇 개 더 들어 있어 토큰이 여럿이다";
  const fits = counter.count(prefix + row);
  assert.ok(fits - 1 - counter.count(prefix) >= 8);
  const none = async (limit: number) => (await chunkDocument(doc(row), { ...datasetChunkingDefaults, method: "none", maxTokens: limit }, { documentPrefix: prefix, inputLimit: null }, counter)).oversized;
  assert.equal(await none(fits), 0);
  assert.equal(await none(fits - 1), 1);
  // 접두가 한도를 거의 다 쓰면 설정 오류.
  await assert.rejects(chunkDocument(doc(body), { ...datasetChunkingDefaults, maxTokens: 12 }, { documentPrefix: "a long document prefix that eats the budget: ", inputLimit: null }, counter), /invalid chunk options/);
});

test("임베딩 글이 따로 있으면 그것을 자르고 각 청크의 body 는 문서 본문 전체", async () => {
  const document = doc("질문: 청킹이란?\n답: 문서를 토큰 한도에 맞게 나누는 일.", { embedText: "질문: 청킹이란?", tabular: true });
  const { chunks } = await chunkDocument(document, { ...datasetChunkingDefaults, method: "none" }, noPrefix, counter);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].embedText, "질문: 청킹이란?");
  assert.equal(chunks[0].body, document.body);
  assert.equal(chunks[0].tokenCount, counter.count("질문: 청킹이란?"));
});

test("표 형태 행은 행마다 따로 청킹한다: minTokens 가 있어도 다른 행과 합치지 않는다", async () => {
  const rows = ["사과 | 빨강", "바나나 | 노랑", "포도 | 보라"].map((body, i) => doc(body, { docId: `row-${i}`, tabular: true }));
  const chunking: DatasetChunking = { ...datasetChunkingDefaults, method: "recursive", minTokens: 50 };
  const chunks = (await Promise.all(rows.map((row) => chunkDocument(row, chunking, noPrefix, counter)))).flatMap((result) => result.chunks);
  assert.deepEqual(chunks.map((chunk) => [chunk.docId, chunk.chunkIndex, chunk.body]), rows.map((row) => [row.docId, 0, row.body]));
});

test("내용 해시: 같은 청크면 같고 본문이 바뀐 청크만 바뀐다", async () => {
  const chunking: DatasetChunking = { ...datasetChunkingDefaults, maxTokens: 32, overlapTokens: 0 };
  const paragraphs = Array.from({ length: 6 }, (_, i) => `문단 ${i} 은 독립된 내용을 담는다. 토큰이 충분히 많아 한 청크가 된다.`);
  const before = (await chunkDocument(doc(paragraphs.join("\n\n")), chunking, noPrefix, counter)).chunks;
  paragraphs[3] = "문단 3 을 고쳤다. 내용이 달라졌으니 이 청크의 해시만 바뀐다.";
  const after = (await chunkDocument(doc(paragraphs.join("\n\n")), chunking, noPrefix, counter)).chunks;
  assert.equal(before.length, after.length);
  const changed = before.map((chunk, i) => chunk.contentHash !== after[i].contentHash);
  assert.equal(changed.filter(Boolean).length, 1);
  assert.match(before[0].contentHash, /^[0-9a-f]{64}$/);
});

test("빈 문서는 청크가 없다", async () => {
  assert.deepEqual(await chunkDocument(doc("  \n "), datasetChunkingDefaults, noPrefix, counter), { chunks: [], oversized: 0, splitSentences: 0, midSentenceCuts: 0, noOverlapChunks: 0, semantic: null });
});

test("tokenStats: 최근접 순위 백분위", () => {
  assert.equal(tokenStats([]), null);
  assert.deepEqual(tokenStats([5]), { min: 5, max: 5, mean: 5, p50: 5, p95: 5 });
  assert.deepEqual(tokenStats([10, 1, 4, 3, 2, 9, 8, 7, 6, 5]), { min: 1, max: 10, mean: 5.5, p50: 5, p95: 10 });
  assert.deepEqual(tokenStats(Array.from({ length: 100 }, (_, i) => i + 1)), { min: 1, max: 100, mean: 50.5, p50: 50, p95: 95 });
});

test("큰 문서(4MB): 내장 Qwen3.5 카운터로 처리 시간과 작업량이 길이에 비례한다", async (t) => {
  const measure = async (chars: number, method: "token" | "recursive" | "markdown") => {
    let body = "";
    for (let seed = 1; body.length < chars; seed++) body += sampleMarkdown(seed, 50);
    body = body.slice(0, chars);
    let counted = 0;
    const metered = { name: counter.name, count: (text: string) => ((counted += text.length), counter.count(text)) };
    const started = performance.now();
    const { chunks } = await chunkDocument(doc(body, { markdown: true }), { ...datasetChunkingDefaults, method }, noPrefix, metered);
    return { ms: performance.now() - started, chunks: chunks.length, work: counted / body.length, maxTokens: Math.max(...chunks.map((chunk) => chunk.tokenCount)) };
  };
  for (const method of ["token", "recursive", "markdown"] as const) {
    const small = await measure(1_000_000, method);
    const large = await measure(4_000_000, method);
    t.diagnostic(`qwen3.5 ${method}: 1MB ${small.ms.toFixed(0)}ms ${small.chunks} chunks work=${small.work.toFixed(1)} | 4MB ${large.ms.toFixed(0)}ms ${large.chunks} chunks work=${large.work.toFixed(1)} max=${large.maxTokens}`);
    assert.ok(large.maxTokens <= 512);
    assert.ok(large.work <= small.work * 1.25 + 1, `${method}: work grew ${small.work.toFixed(1)} → ${large.work.toFixed(1)}`);
  }
});

test("semantic: 임베더로 문장 단위를 나누고 계측을 돌려준다, 임베더가 없으면 던진다", async () => {
  const body = ["사과는 과수원에서 자란다.", "사과를 가을에 딴다.", "사과를 씻는다.", "로켓이 발사된다.", "로켓이 궤도에 오른다.", "로켓이 돌아온다."].join(" ");
  const topic = (text: string) => [(text.match(/사과/g) ?? []).length + 0.01, (text.match(/로켓/g) ?? []).length + 0.01];
  let calls = 0;
  const embed = async (texts: string[]) => ((calls += 1), texts.map(topic));
  const chunking: DatasetChunking = { ...datasetChunkingDefaults, method: "semantic", overlapTokens: 0, semantic: { breakpointPercentile: 80, windowSentences: 0 } };
  const result = await chunkDocument(doc(body), chunking, noPrefix, counter, { embed });
  assert.deepEqual(result.chunks.map((chunk) => chunk.body), [body.slice(0, body.indexOf("로켓이 발사")).trim(), body.slice(body.indexOf("로켓이 발사"))]);
  assert.equal(result.semantic?.units, 6);
  assert.equal(result.semantic?.embedCalls, calls);
  assert.equal(result.midSentenceCuts, 0);
  // semantic 설정이 없는 옛 모양도 출발값으로 동작한다.
  const { semantic: _omit, ...legacy } = chunking;
  assert.ok((await chunkDocument(doc(body), legacy, noPrefix, counter, { embed })).chunks.length >= 1);
  await assert.rejects(chunkDocument(doc(body), chunking, noPrefix, counter), /needs an embedder/);
});

test("recursive: 결과에 문장 단위 계측(splitSentences · midSentenceCuts · noOverlapChunks)이 붙는다", async () => {
  const body = "짧은 문장이다. " + "아주 긴 문장 ".repeat(200) + "끝. 다음 문장이다.";
  const result = await chunkDocument(doc(body), { ...datasetChunkingDefaults, maxTokens: 64, overlapTokens: 8 }, noPrefix, counter);
  assert.equal(result.splitSentences, 1);
  assert.ok(result.midSentenceCuts > 0);
  assert.equal(result.semantic, null);
});
