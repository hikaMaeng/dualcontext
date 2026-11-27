import assert from "node:assert/strict";
import test from "node:test";
import { ParseError } from "../index.js";
import { docxFile, records, tempFiles } from "../testing/index.js";
import { decodeEntities, htmlToMarkdown } from "./html.js";
import { coreTitle, docxTitle, firstHeading1 } from "./title.js";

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

test("DOCX 제목(PDF 와 같은 순서): 문서 속성 제목(core.xml) → 첫 Heading1 → 없으면 null", async () => {
  const files = await tempFiles();
  try {
    const paragraphs = [
      { text: "냉각 설비 정비 지침", style: "Title" as const },
      { text: "1. 개요", style: "Heading1" as const },
      { text: "본문." }
    ];
    const withCore = await records(await files.write("a.docx", docxFile(paragraphs, undefined, { coreTitle: "냉각 설비 &amp; 정비 지침" })));
    assert.equal(withCore[0]?.kind === "document" && withCore[0].title, "냉각 설비 &amp; 정비 지침", "core.xml 제목이 첫 Heading1 보다 먼저");
    const noCore = await records(await files.write("b.docx", docxFile(paragraphs)));
    assert.equal(noCore[0]?.kind === "document" && noCore[0].title, "1. 개요", "core.xml 이 없으면 첫 Heading1");
    const emptyCore = await records(await files.write("c.docx", docxFile(paragraphs, undefined, { coreTitle: "  " })));
    assert.equal(emptyCore[0]?.kind === "document" && emptyCore[0].title, "1. 개요", "빈 core 제목은 없는 것과 같다");
    const onlyH2 = await records(await files.write("d.docx", docxFile([{ text: "소제목", style: "Heading2" }, { text: "본문." }])));
    assert.equal(onlyH2[0]?.kind === "document" && onlyH2[0].title, null, "Heading1 이 없으면 null(파일 경로)");
  } finally {
    await files.done();
  }
});

test("DOCX 제목 순수 규칙: dc:title 엔티티 · 공백, 울타리 안 # 무시", () => {
  assert.equal(coreTitle('<cp:coreProperties><dc:title xml:lang="ko"> 제목 &amp;\n 부제 </dc:title></cp:coreProperties>'), "제목 & 부제");
  assert.equal(coreTitle("<cp:coreProperties><dc:title/></cp:coreProperties>"), null);
  assert.equal(firstHeading1("```\n# 코드\n```\n## 둘\n# 하나"), "하나");
  assert.equal(docxTitle(null, "# 첫"), "첫");
  assert.equal(docxTitle("<dc:title></dc:title>", "# 첫"), "첫");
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
