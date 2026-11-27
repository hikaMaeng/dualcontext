import assert from "node:assert/strict";
import test from "node:test";
import { records, tempFiles } from "../testing/index.js";
import { markdownTitle } from "./index.js";

test("MD: 실제 파일을 문서 하나로 읽고 제목은 펜스 밖 첫 ATX 제목(front matter 는 원문에 남긴다)", async () => {
  const files = await tempFiles();
  try {
    const text = "---\ntitle: '앞 제목'\ntags: [a]\n---\n```\n# 코드 안\n```\n\n## 진짜 제목 ##\n\n본문";
    const out = await records(await files.write("doc.md", text));
    assert.deepEqual(out, [{ kind: "document", index: 0, text, title: "진짜 제목", markdown: true }]);
  } finally {
    await files.done();
  }
});

test("MD 제목: 제목 줄이 없으면 front matter title, 그것도 없으면 null", () => {
  assert.equal(markdownTitle("---\ntitle: \"설정 제목\"\n---\n본문만"), "설정 제목");
  assert.equal(markdownTitle("본문만\n#해시태그"), null);
});
