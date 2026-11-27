// 문서 스트리밍(담당 C): 파일 목록 → 파서 → 매핑 → DatasetDocument. 빌드가 소비한다.
// 순서: 파일 순서(출처마다 고정 · revision 이 있으면 revision 의 목록 순서) → 파일 안 레코드 index 순. 같은 데이터면 언제나 같은 순서다.
// 재개: afterDocId 가 속한 파일을 찾아 그 앞 파일은 읽지 않고(행 상한이 있으면 행 수만 센다), 그 파일은 다음 레코드부터(Parquet 은 행 그룹을 건너뛴다).
import { datasetLimitDefaults, type DatasetLimits, type DatasetMapping, type DatasetSource, type SourceRevision } from "dualcontext_domain/common";
import { ParseError, parseFile } from "../../parse/index.js";
import { parquetRowCount } from "../../parse/parquet/index.js";
import { gunzipped } from "../../parse/stream/index.js";
import { textPartChars } from "../../parse/text/parts.js";
import { toDocument } from "../../mapping/index.js";
import type { DatasetContext, DatasetDocument, ReadOptions, SourceFile } from "../../types.js";
import { SourceError } from "../errors/index.js";
import { readable, sha256Of, sourceFiles, verifiedFile } from "../files/index.js";
import { describeTable } from "../table/index.js";

type Pinned = { file: SourceFile; sha256: string | null };

/** revision 에 맞춰 파일 목록을 고정한다. 파일이 없어졌거나 크기가 다르거나 HF 파일 목록이 다르면 source-changed(409). */
function pin(files: SourceFile[], revision: SourceRevision | null): Pinned[] {
  if (revision === null || revision.kind === "table") return files.map((file) => ({ file, sha256: null }));
  if (revision.kind === "huggingface") {
    const paths = files.map((file) => file.path);
    if (paths.length !== revision.files.length || paths.some((p, i) => p !== revision.files[i])) throw new SourceError("source-changed", 409, "Hugging Face file list differs from the pinned revision");
    return files.map((file) => ({ file, sha256: null }));
  }
  const byPath = new Map(files.map((file) => [file.path, file]));
  return revision.files.map((entry) => {
    const file = byPath.get(entry.path);
    if (file === undefined) throw new SourceError("source-changed", 409, `file removed since the build started: ${entry.path}`);
    if (file.size !== entry.size) throw new SourceError("source-changed", 409, `file size changed since the build started: ${entry.path}`);
    return { file, sha256: entry.sha256 === "" ? null : entry.sha256 };
  });
}

/** afterDocId 가 가리키는 (파일 순번, 레코드 index). 목록 뒤쪽부터 찾는다: 경로가 같거나 `경로#숫자`. 못 찾으면 source-changed. */
export function resumePoint(paths: string[], afterDocId: string): { fileIndex: number; recordIndex: number } {
  for (let i = paths.length - 1; i >= 0; i -= 1) {
    const p = paths[i] as string;
    if (afterDocId === p) return { fileIndex: i, recordIndex: 0 };
    if (afterDocId.startsWith(`${p}#`)) {
      const rest = afterDocId.slice(p.length + 1);
      if (/^\d+$/.test(rest)) return { fileIndex: i, recordIndex: Number(rest) };
    }
  }
  throw new SourceError("source-changed", 409, `resume point ${afterDocId} is not in the source`);
}

/** 파일의 레코드 수(재개 때 행 상한 계산용). Parquet 은 메타데이터만, 그 밖은 끝까지 파싱해 센다(형식 오류면 그 앞까지). */
async function recordCount(file: SourceFile, signal?: AbortSignal): Promise<number> {
  if (file.format === "parquet") return parquetRowCount(file, signal);
  let count = 0;
  try {
    for await (const _ of parseFile(file, signal)) count += 1;
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
  }
  return count;
}

/**
 * 출처의 문서를 항상 같은 순서로 스트리밍한다(빌드가 소비한다). table 출처는 문서를 내놓지 않는다(빌드가 기존 테이블을 그대로 쓴다):
 * 부르면 오류. revision 을 주면 그 revision 의 데이터를 읽는다(HF sha · 파일 해시 확인).
 * 형식 미지원 · 상한 초과 · 형식 오류 파일은 onSkip 으로 알리고 다음 파일로 간다. 입출력 · 취소 · source-changed 는 그대로 던진다.
 */
export async function* readDocuments(
  ctx: DatasetContext,
  input: { source: DatasetSource; mapping: DatasetMapping | null; revision: SourceRevision | null },
  options: ReadOptions
): AsyncIterable<DatasetDocument> {
  const { source, mapping, revision } = input;
  if (source.kind === "table") throw new Error("table sources have no documents: the build uses the table as it is");
  const { signal, limits, onSkip } = options;
  const listed = await sourceFiles(ctx, source, { limits, revision, signal, onSkip });
  const files = pin(listed.files, revision);
  const maxRows = source.kind === "huggingface" ? source.maxRows : null;
  const resume =
    options.afterDocId === undefined
      ? null
      : resumePoint(
          files.map((entry) => entry.file.path),
          options.afterDocId
        );
  let rows = 0;
  for (let i = 0; i < files.length; i += 1) {
    if (maxRows !== null && rows >= maxRows) return;
    const { file, sha256 } = files[i] as Pinned;
    if (resume !== null && i < resume.fileIndex) {
      if (maxRows !== null && readable(file, limits)) rows += await recordCount(file, signal);
      continue;
    }
    if (file.format === null) {
      onSkip?.(file.path, "unsupported");
      continue;
    }
    if (file.size > limits.maxFileBytes) {
      onSkip?.(file.path, "too-large", `${file.size} bytes`);
      continue;
    }
    const startIndex = resume !== null && i === resume.fileIndex ? resume.recordIndex + 1 : 0;
    rows += startIndex;
    if (sha256 !== null && file.format === "parquet" && (await sha256Of(file, signal)) !== sha256) {
      throw new SourceError("source-changed", 409, `file changed since the build started: ${file.path}`);
    }
    try {
      for await (const record of parseFile(sha256 !== null ? verifiedFile(file, sha256) : file, signal, { startIndex })) {
        if (maxRows !== null && rows >= maxRows) return;
        rows += 1;
        const document = toDocument(record, mapping, file);
        if (document !== null) yield document;
      }
    } catch (error) {
      if (!(error instanceof ParseError)) throw error;
      onSkip?.(file.path, "parse-error", error.message);
    }
  }
}

/** 파일 하나의 예상 문서 수(모르면 null). 줄 수로 어림하는 형식(JSONL · CSV)은 파일을 한 번 훑는다. */
async function estimateFile(file: SourceFile, signal?: AbortSignal): Promise<number | null> {
  switch (file.format) {
    case "pdf":
    case "docx":
      return 1;
    case "markdown":
    case "text":
      // 부분은 글자 수 기준이라 바이트로는 어림이다(한글은 글자당 3바이트).
      return Math.max(1, Math.ceil(file.size / (2 * textPartChars)));
    case "parquet":
      return parquetRowCount(file, signal);
    case "jsonl":
    case "csv": {
      let lines = 0;
      let last = 10;
      for await (const chunk of gunzipped(file).stream(signal)) {
        for (let k = 0; k < chunk.length; k += 1) if (chunk[k] === 10) lines += 1;
        if (chunk.length > 0) last = chunk[chunk.length - 1] as number;
      }
      if (last !== 10) lines += 1;
      return file.format === "csv" ? Math.max(0, lines - 1) : lines;
    }
    default:
      return null;
  }
}

/** 이미 받은 파일 목록의 예상 문서 수(다시 탐색하지 않는다). 모르는 형식이 하나라도 있으면 null. */
export async function estimateDocuments(files: SourceFile[], limits: DatasetLimits, signal?: AbortSignal): Promise<number | null> {
  let total = 0;
  for (const file of files) {
    if (!readable(file, limits)) continue;
    const count = await estimateFile(file, signal);
    if (count === null) return null;
    total += count;
  }
  return total;
}

/**
 * 예상 문서 수(진행률 · 상한 사전 검사). 모르면 null. 테이블은 행 수, HF 는 datasets-server 의 분할 행 수(행 상한 적용).
 * 파일 revision 을 주면 폴더를 다시 탐색하지 않고 그 목록으로 센다(빌드는 revision 을 고정한 뒤 부른다).
 */
export async function countDocuments(
  ctx: DatasetContext,
  source: DatasetSource,
  signal?: AbortSignal,
  limits: DatasetLimits = datasetLimitDefaults,
  revision: SourceRevision | null = null
): Promise<number | null> {
  if (source.kind === "table") return (await describeTable(ctx, source.table)).rows;
  if (source.kind === "huggingface") {
    const splits = await ctx.hf.splits(source.repo, source.revision);
    const rows = splits.configs.find((c) => c.config === (source.config || "default"))?.splits.find((s) => s.split === source.split)?.rows ?? null;
    if (rows === null) return null;
    return source.maxRows === null ? rows : Math.min(rows, source.maxRows);
  }
  const { files } = await sourceFiles(ctx, source, { limits, signal, revision });
  return estimateDocuments(files, limits, signal);
}
