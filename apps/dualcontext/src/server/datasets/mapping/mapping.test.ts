import assert from "node:assert/strict";
import test from "node:test";
import { contentHash, guessMapping, renderTemplate, toDocument } from "./index.js";

test("renderTemplate: {열} 채우기, 없는 열은 빈 글, 객체는 JSON, {{ }} 는 중괄호, 점 경로", () => {
  const values = { q: "질문", n: 3, obj: { a: [1] }, "a.b": "점 이름", nested: { deep: "깊음" }, none: null };
  assert.equal(renderTemplate("Q: {q} / {n} / {obj} / {missing}|{none}|", values), 'Q: 질문 / 3 / {"a":[1]} / |' + "|");
  assert.equal(renderTemplate("{{q}} {{{q}}}", values), "{q} {질문}");
  assert.equal(renderTemplate("{a.b} {nested.deep} { q }", values), "점 이름 깊음 질문");
});

test("guessMapping: 이름 사전으로 id · 제목 · 본문을 고르고 질문 · 답 꼴은 본문에 둘을 함께 넣는다", () => {
  assert.deepEqual(guessMapping(["Doc_ID", "Title", "Content"], []), { title: "{Title}", body: "{Content}", embedText: "", sourceId: "{Doc_ID}" });
  assert.deepEqual(guessMapping(["instruction", "output"], []), { title: "{instruction}", body: "{instruction}\n\n{output}", embedText: "", sourceId: "" });
  assert.deepEqual(guessMapping(["질문", "답변", "번호"], []), { title: "{질문}", body: "{질문}\n\n{답변}", embedText: "", sourceId: "{번호}" });
});

test("guessMapping: 이름으로 못 찾으면 평균 글이 가장 긴 열이 본문", () => {
  const rows = [
    { code: "A1", memo: "짧음", long_field: "아주 긴 글이 들어 있는 열입니다".repeat(3) },
    { code: "A2", memo: "짧다", long_field: "또 긴 글".repeat(10) }
  ];
  assert.deepEqual(guessMapping(["code", "memo", "long_field"], rows), { title: "", body: "{long_field}", embedText: "", sourceId: "" });
  assert.deepEqual(guessMapping([], []), { title: "", body: "", embedText: "", sourceId: "" });
});

test("toDocument(표): docId = 경로#index, 빈 제목은 원본 ID → docId, 빈 embedText 는 본문, 빈 본문은 null", () => {
  const mapping = { title: "", body: "{q}\n{a}", embedText: "", sourceId: "{id}" };
  const doc = toDocument({ kind: "row", index: 4, values: { id: "x-9", q: "질문", a: "답" } }, mapping, { path: "data/qa.csv" });
  assert.deepEqual(doc, {
    docId: "data/qa.csv#4",
    sourceId: "x-9",
    title: "x-9",
    body: "질문\n답",
    embedText: "질문\n답",
    markdown: false,
    tabular: true,
    contentHash: contentHash("x-9", "질문\n답", "질문\n답")
  });
  const noId = toDocument({ kind: "row", index: 0, values: { q: "a", a: "b" } }, { ...mapping, sourceId: "", embedText: "{q}" }, { path: "f.jsonl" });
  assert.equal(noId?.sourceId, "0");
  assert.equal(noId?.title, "f.jsonl#0");
  assert.equal(noId?.embedText, "a");
  assert.equal(toDocument({ kind: "row", index: 1, values: { q: "", a: " " } }, { ...mapping, body: "{q}{a}" }, { path: "f" }), null);
});

test("toDocument(표, 매핑 없음): 본문은 열: 값 줄", () => {
  const doc = toDocument({ kind: "row", index: 2, values: { a: 1, b: { c: true } } }, null, { path: "x.json" });
  assert.equal(doc?.body, 'a: 1\nb: {"c":true}');
});

test("toDocument(글): 첫 부분은 docId = 경로, 둘째 부분부터 경로#index, 제목 없으면 경로, 빈 글은 null", () => {
  const first = toDocument({ kind: "document", index: 0, text: "# 제목\n본문", title: "제목", markdown: true }, null, { path: "docs/a.md" });
  assert.equal(first?.docId, "docs/a.md");
  assert.equal(first?.title, "제목");
  assert.equal(first?.markdown, true);
  assert.equal(first?.tabular, false);
  const second = toDocument({ kind: "document", index: 1, text: "이어짐", title: null, markdown: false }, null, { path: "docs/a.txt" });
  assert.equal(second?.docId, "docs/a.txt#1");
  assert.equal(second?.title, "docs/a.txt");
  assert.equal(toDocument({ kind: "document", index: 0, text: " \n", title: null, markdown: false }, null, { path: "e.txt" }), null);
});

test("contentHash: 같은 내용이면 같고 경계가 다르면 다르다", () => {
  assert.equal(contentHash("a", "b", "c"), contentHash("a", "b", "c"));
  assert.notEqual(contentHash("ab", "", "c"), contentHash("a", "b", "c"));
});
