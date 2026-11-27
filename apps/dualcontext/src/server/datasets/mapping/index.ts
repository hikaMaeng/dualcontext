// 필드 매핑(담당 C): 표 형태 레코드 → DatasetDocument. 값은 `{컬럼}` 템플릿. 글 문서(MD · TXT · PDF · DOCX)는 매핑 없이 제목 = 첫 제목 또는 파일 경로.
import { createHash } from "node:crypto";
import type { DatasetMapping } from "dualcontext_domain/common";
import type { DatasetDocument, ParsedRecord } from "../types.js";
import { renderTemplate, valueText } from "./template.js";

export { guessMapping } from "./guess.js";
export { renderTemplate } from "./template.js";

/** body + embedText + title 의 sha256(다시 동기화에서 벡터 복사 판단). 구분자 NUL 로 경계가 섞이지 않게 한다. */
export function contentHash(title: string, body: string, embedText: string): string {
  return createHash("sha256").update(title).update("\u0000").update(body).update("\u0000").update(embedText).digest("hex");
}

/**
 * 레코드 하나를 문서로. 본문이 비면 null(건너뜀). docId = `<파일 경로>#<index>`(표) 또는 `<파일 경로>`(글 문서 하나).
 * 큰 글 파일이 부분으로 나뉘면 둘째 부분부터 `<파일 경로>#<index>` 다(index 0 은 언제나 `<파일 경로>`).
 * 표 행에 매핑이 없으면(null · 본문 템플릿이 빈 글) 본문은 `열: 값` 줄들이다.
 */
export function toDocument(record: ParsedRecord, mapping: DatasetMapping | null, file: { path: string }): DatasetDocument | null {
  if (record.kind === "document") {
    if (record.text.trim() === "") return null;
    const docId = record.index === 0 ? file.path : `${file.path}#${record.index}`;
    const title = record.title ?? file.path;
    return { docId, sourceId: docId, title, body: record.text, embedText: record.text, markdown: record.markdown, tabular: false, contentHash: contentHash(title, record.text, record.text) };
  }
  const docId = `${file.path}#${record.index}`;
  const body =
    mapping !== null && mapping.body.trim() !== ""
      ? renderTemplate(mapping.body, record.values)
      : Object.entries(record.values)
          .map(([key, value]) => `${key}: ${valueText(value)}`)
          .join("\n");
  if (body.trim() === "") return null;
  const mappedId = mapping !== null && mapping.sourceId.trim() !== "" ? renderTemplate(mapping.sourceId, record.values).trim() : "";
  const sourceId = mappedId !== "" ? mappedId : String(record.index);
  const mappedTitle = mapping !== null && mapping.title.trim() !== "" ? renderTemplate(mapping.title, record.values).trim() : "";
  const title = mappedTitle !== "" ? mappedTitle : mappedId !== "" ? mappedId : docId;
  const mappedEmbed = mapping !== null && mapping.embedText.trim() !== "" ? renderTemplate(mapping.embedText, record.values) : "";
  const embedText = mappedEmbed.trim() !== "" ? mappedEmbed : body;
  return { docId, sourceId, title, body, embedText, markdown: false, tabular: true, contentHash: contentHash(title, body, embedText) };
}
