import assert from "node:assert/strict";
import test from "node:test";
import { ParseError } from "../index.js";
import { docxFile, records, tempFiles } from "../testing/index.js";
import { decodeEntities, htmlToMarkdown } from "./html.js";

test("DOCX: 실제 파일의 제목 스타일은 # 줄, 문단은 빈 줄, 표는 | 행으로 옮기고 제목은 첫 제목", async () => {
  const files = await tempFiles();
  try {
    const bytes = docxFile(
      [
        { text: "사내 규정", style: "Heading1" },
        { text: "첫 문단 <특수> & 기호." },
        { text: "휴가", style: "Heading2" },
        { text: "연차는 15일이다." }
      ],
      [
        ["구분", "일수"],
        ["연차", "15"]
      ]
    );
    const out = await records(await files.write("rules.docx", bytes));
    assert.equal(out.length, 1);
    const doc = out[0];
    assert.ok(doc?.kind === "document");
    assert.equal(doc.title, "사내 규정");
    assert.equal(doc.markdown, true);
    assert.equal(doc.text, "# 사내 규정\n\n첫 문단 <특수> & 기호.\n\n## 휴가\n\n연차는 15일이다.\n\n| 구분 | 일수 |\n| 연차 | 15 |");
  } finally {
    await files.done();
  }
});

test("DOCX: zip 이 아닌 파일은 ParseError", async () => {
  const files = await tempFiles();
  try {
    await assert.rejects(records(await files.write("fake.docx", "plain text")), ParseError);
  } finally {
    await files.done();
  }
});

test("HTML → 마크다운: 목록 · 줄바꿈 · 그림 제거 · 엔티티", () => {
  assert.equal(htmlToMarkdown('<p>a<br />b</p><ul><li>하나</li><li><strong>둘</strong></li></ul><p><img src="data:x"/>끝</p>'), "a\nb\n\n- 하나\n- 둘\n\n끝");
  assert.equal(decodeEntities("&lt;&#65;&#x42;&amp;&unknown;"), "<AB&&unknown;");
});
