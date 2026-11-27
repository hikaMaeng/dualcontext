// 파서 진입점(담당 C). 형식마다 parse/<format>/ 폴더 하나(csv · jsonl · json · markdown · text · parquet · pdf · docx)가 Parser 를 내보내고 여기서 고른다.
// 라이브러리(번들 시험 2026-11-27 통과): csv-parse, hyparquet + hyparquet-compressors, unpdf, mammoth. 서버 dist 는 node_modules 없는 번들이다.
import type { DatasetFormat } from "dualcontext_domain/common";
import type { ParsedRecord, SourceFile } from "../types.js";

/** 형식 하나의 파서. 파일 전체를 메모리에 올리지 않는다(PDF · DOCX 는 파일 크기 상한 안에서 예외). 레코드 index 는 파일 안 순번(0부터). */
export type Parser = (file: SourceFile, signal?: AbortSignal) => AsyncIterable<ParsedRecord>;

/** 확장자로 형식을 정한다(.csv .tsv? .jsonl .ndjson .json .md .markdown .txt .parquet .pdf .docx). 모르면 null. */
export function formatOf(fileName: string): DatasetFormat | null {
  throw new Error("not implemented: datasets/parse/formatOf");
}

/** 표 형태 형식인지(매핑 대상). csv · jsonl · json(객체 배열) · parquet. */
export function isTabular(format: DatasetFormat): boolean {
  throw new Error("not implemented: datasets/parse/isTabular");
}

/** 형식에 맞는 파서로 읽는다. file.format 이 null 이면 오류. */
export function parseFile(file: SourceFile, signal?: AbortSignal): AsyncIterable<ParsedRecord> {
  throw new Error("not implemented: datasets/parse/parseFile");
}
