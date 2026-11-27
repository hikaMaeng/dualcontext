// 필드 매핑(담당 C): 표 형태 레코드 → DatasetDocument. 값은 `{컬럼}` 템플릿. 글 문서(MD · TXT · PDF · DOCX)는 매핑 없이 제목 = 첫 제목 또는 파일 경로.
import type { DatasetMapping } from "dualcontext_domain/common";
import type { DatasetDocument, ParsedRecord } from "../types.js";

/** 열 이름 · 표본 행으로 제목 · 본문 · 원본 ID 를 추정한다(title/question/text/body/content/id 같은 이름과 평균 길이). */
export function guessMapping(columns: string[], rows: Record<string, unknown>[]): DatasetMapping {
  throw new Error("not implemented: datasets/mapping/guessMapping");
}

/** `{컬럼}` 을 행의 값으로 채운다. 없는 열은 빈 글, 객체 · 배열은 JSON 글. `{{` `}}` 는 중괄호 글자. */
export function renderTemplate(template: string, values: Record<string, unknown>): string {
  throw new Error("not implemented: datasets/mapping/renderTemplate");
}

/** 레코드 하나를 문서로. 본문이 비면 null(건너뜀). docId = `<파일 경로>#<index>`(표) 또는 `<파일 경로>`(글 문서 하나). */
export function toDocument(record: ParsedRecord, mapping: DatasetMapping | null, file: { path: string }): DatasetDocument | null {
  throw new Error("not implemented: datasets/mapping/toDocument");
}
