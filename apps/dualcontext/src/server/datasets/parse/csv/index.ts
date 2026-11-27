// CSV · TSV 파서(담당 C): csv-parse 스트림으로 한 행씩 읽는다. 첫 줄은 열 이름(빈 이름은 column_<n>, 중복은 <이름>_<n>).
// 구분자는 확장자로 정한다(.tsv → 탭, 그 밖 → 쉼표). 열 수가 다른 행도 받는다(모자란 열은 없음).
import { Readable } from "node:stream";
import { parse } from "csv-parse";
import type { Parser } from "../index.js";

/** 한 레코드의 상한(글자). 닫히지 않은 따옴표 하나가 파일 전체를 한 칸으로 쌓지 않게 한다. */
const maxRecordChars = 16 * 1024 * 1024;

/** 열 이름 정리: 앞뒤 공백 제거, 빈 이름과 중복 이름을 결정적으로 바꾼다. */
export function headerNames(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((value, index) => {
    const base = String(value ?? "").trim() || `column_${index + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}_${count}`;
  });
}

export const parseCsv: Parser = async function* (file, signal, options) {
  const delimiter = /\.tsv(\.gz)?$/i.test(file.path) ? "\t" : ",";
  const source = Readable.from(file.stream(signal));
  const parser = parse({ columns: headerNames, bom: true, delimiter, relax_column_count: true, relax_quotes: true, skip_empty_lines: true, max_record_size: maxRecordChars });
  source.on("error", (error) => parser.destroy(error));
  source.pipe(parser);
  const startIndex = options?.startIndex ?? 0;
  let index = 0;
  try {
    for await (const values of parser as AsyncIterable<Record<string, unknown>>) {
      if (index >= startIndex) yield { kind: "row", index, values };
      index += 1;
    }
  } finally {
    // 중간에 멈추면(미리보기 · 행 상한) 원본 파일 스트림까지 닫는다.
    source.destroy();
    parser.destroy();
  }
};
