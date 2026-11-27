// 파서 진입점(담당 C). 형식마다 parse/<format>/ 폴더 하나(csv · jsonl · json · markdown · text · parquet · pdf · docx)가 Parser 를 내보내고 여기서 고른다.
// 라이브러리(번들 시험 2026-11-27 통과): csv-parse, hyparquet + hyparquet-compressors, unpdf, mammoth. 서버 dist 는 node_modules 없는 번들이다.
import type { DatasetFormat } from "dualcontext_domain/common";
import { isAbort } from "../../collect/abort/index.js";
import type { ParsedRecord, SourceFile } from "../types.js";
import { parseCsv } from "./csv/index.js";
import { parseDocx } from "./docx/index.js";
import { parseJson } from "./json/index.js";
import { parseJsonl } from "./jsonl/index.js";
import { parseMarkdown } from "./markdown/index.js";
import { parseParquet } from "./parquet/index.js";
import { parsePdf } from "./pdf/index.js";
import { gunzipped } from "./stream/index.js";
import { parseText } from "./text/index.js";

/** 파서 선택 인자. startIndex: 이 레코드 index 부터 내놓는다(앞은 건너뜀). Parquet 은 행 그룹을 건너뛰어 읽지 않고, 나머지는 읽되 내놓지 않는다. */
export type ParseOptions = { startIndex?: number };

/** 형식 하나의 파서. 파일 전체를 메모리에 올리지 않는다(PDF · DOCX 는 파일 크기 상한 안에서 예외). 레코드 index 는 파일 안 순번(0부터, 빈틈 없음). */
export type Parser = (file: SourceFile, signal?: AbortSignal, options?: ParseOptions) => AsyncIterable<ParsedRecord>;

/** 파일 내용이 형식에 맞지 않아 읽지 못했다(빌드는 그 파일을 parse-error 로 건너뛴다). 입출력 · 취소 오류는 이것으로 바꾸지 않는다. */
export class ParseError extends Error {
  readonly path: string;
  constructor(path: string, cause: unknown) {
    super(`${path}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = "ParseError";
    this.path = path;
  }
}

const extensions: Record<string, DatasetFormat> = {
  ".csv": "csv",
  ".tsv": "csv",
  ".jsonl": "jsonl",
  ".ndjson": "jsonl",
  ".json": "json",
  ".md": "markdown",
  ".markdown": "markdown",
  ".txt": "text",
  ".parquet": "parquet",
  ".pdf": "pdf",
  ".docx": "docx"
};

/** gzip 압축을 허용하는 형식(순차로 읽는 것만). */
const gzipFormats = new Set<DatasetFormat>(["csv", "jsonl", "json", "markdown", "text"]);

/** 확장자로 형식을 정한다(.csv .tsv .jsonl .ndjson .json .md .markdown .txt .parquet .pdf .docx, 순차 형식은 뒤에 .gz 허용). 모르면 null. */
export function formatOf(fileName: string): DatasetFormat | null {
  const lower = fileName.toLowerCase();
  const compressed = lower.endsWith(".gz");
  const base = compressed ? lower.slice(0, -3) : lower;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || base.slice(0, dot).endsWith("/")) return null;
  const format = extensions[base.slice(dot)] ?? null;
  if (format === null || (compressed && !gzipFormats.has(format))) return null;
  return format;
}

/** 표 형태 형식인지(매핑 대상). csv · jsonl · json(객체 배열) · parquet. */
export function isTabular(format: DatasetFormat): boolean {
  return format === "csv" || format === "jsonl" || format === "json" || format === "parquet";
}

const parsers: Record<DatasetFormat, Parser> = {
  csv: parseCsv,
  jsonl: parseJsonl,
  json: parseJson,
  markdown: parseMarkdown,
  text: parseText,
  parquet: parseParquet,
  pdf: parsePdf,
  docx: parseDocx
};

/**
 * 입출력 오류 표시. 키 = 출처 파일의 stream · slice 가 던진 오류 객체, 범위 = 프로세스, 수명 = 오류 객체가 살아 있는 동안(WeakSet 이라 상한 불필요),
 * 비우는 쪽 = GC. 파서 안에서 난 오류 중 이것이 아닌 것만 ParseError 로 바꾼다(네트워크 끊김이 「형식 오류로 건너뜀」이 되지 않게).
 */
const ioErrors = new WeakSet<object>();

function markIo(error: unknown): never {
  if (typeof error === "object" && error !== null) ioErrors.add(error);
  throw error;
}

/** 형식에 맞는 파서로 읽는다. file.format 이 null 이면 오류. 형식 오류는 ParseError, 입출력 · 취소 오류는 그대로 던진다. */
export async function* parseFile(file: SourceFile, signal?: AbortSignal, options?: ParseOptions): AsyncIterable<ParsedRecord> {
  if (file.format === null) throw new Error(`unsupported format: ${file.path}`);
  // 표시는 압축 해제 앞(원래 파일)에 단다: 깨진 gzip 은 형식 오류다.
  const tracked: SourceFile = {
    ...file,
    stream: async function* (inner) {
      try {
        yield* file.stream(inner);
      } catch (error) {
        markIo(error);
      }
    },
    slice: (start, end, inner) => file.slice(start, end, inner).catch(markIo)
  };
  try {
    yield* parsers[file.format](gunzipped(tracked), signal, options);
  } catch (error) {
    if (isAbort(error) || signal?.aborted || (typeof error === "object" && error !== null && ioErrors.has(error)) || error instanceof ParseError) throw error;
    throw new ParseError(file.path, error);
  }
}
