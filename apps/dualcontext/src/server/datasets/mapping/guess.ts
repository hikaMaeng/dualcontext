// 자동 매핑 추정(순수 로직): 열 이름 사전 + 표본 행의 평균 글 길이. 결과는 화면이 고칠 수 있는 출발값이다.
// 질문 · 답 꼴(question/answer, instruction/output, prompt/response …)이면 본문에 둘을 함께 넣고 제목은 질문이다.
import type { DatasetMapping } from "dualcontext_domain/common";
import { valueText } from "./template.js";

const titleNames = ["title", "제목", "headline", "heading", "subject", "name", "이름", "question", "질문", "query", "instruction", "prompt", "q"];
const bodyNames = ["text", "body", "content", "본문", "내용", "document", "passage", "article", "context", "answer", "답변", "답", "response", "output", "completion", "description", "설명", "summary", "요약", "a"];
const idNames = ["id", "uuid", "docid", "sourceid", "key", "번호", "idx", "index"];
const questionNames = new Set(["question", "질문", "query", "instruction", "prompt", "q"]);
const answerNames = new Set(["answer", "답변", "답", "response", "output", "completion", "a"]);

/** 비교용 열 이름: 소문자, 영숫자 · 한글만(`doc_id` · `Doc-ID` → `docid`). */
const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9가-힣]/g, "");

function byName(columns: string[], names: string[], taken: Set<string>): string | null {
  for (const wanted of names) {
    const found = columns.find((column) => !taken.has(column) && normalize(column) === wanted);
    if (found !== undefined) return found;
  }
  return null;
}

function averageLength(rows: Record<string, unknown>[], column: string): number {
  if (rows.length === 0) return 0;
  let total = 0;
  for (const row of rows) {
    const value = row[column];
    total += typeof value === "string" ? value.length : value === null || value === undefined ? 0 : valueText(value).length / 4;
  }
  return total / rows.length;
}

/** 열 이름 · 표본 행으로 제목 · 본문 · 원본 ID 를 추정한다(title/question/text/body/content/id 같은 이름과 평균 길이). */
export function guessMapping(columns: string[], rows: Record<string, unknown>[]): DatasetMapping {
  const taken = new Set<string>();
  const id = byName(columns, idNames, taken);
  if (id !== null) taken.add(id);
  const title = byName(columns, titleNames, taken);
  if (title !== null) taken.add(title);
  let body = byName(columns, bodyNames, taken);
  if (body === null) {
    // 이름으로 못 찾으면 글이 가장 긴 열(문자열 열 우선).
    let best = 0;
    for (const column of columns) {
      if (taken.has(column)) continue;
      const length = averageLength(rows, column);
      if (length > best) {
        best = length;
        body = column;
      }
    }
  }
  const ref = (column: string) => `{${column}}`;
  if (body === null) return { title: title === null ? "" : ref(title), body: title === null ? "" : ref(title), embedText: "", sourceId: id === null ? "" : ref(id) };
  const qa = title !== null && questionNames.has(normalize(title)) && answerNames.has(normalize(body));
  return {
    title: title === null ? "" : ref(title),
    body: qa ? `${ref(title as string)}\n\n${ref(body)}` : ref(body),
    embedText: "",
    sourceId: id === null ? "" : ref(id)
  };
}
