// 출처 미리보기(담당 C): `POST /datasets/preview` 의 출처 부분. 저장하지 않고 앞부분만 읽는다(표본 문서 limit 개 + 1 로 더 있는지 판단).
// 폴더는 표본이 차면 탐색을 멈춘다(큰 폴더의 전체 탐색은 9p bind 에서 수십 초~분). 그때 전체 파일 수 · 예상 청크는 null 이다.
// HF 는 datasets-server 표본(/rows)을 먼저 쓰고, 못 쓰면 파일을 직접 읽는다. 응답의 큰 값은 잘라 보이고(displayChars), 청킹 표본에는 자르지 않은 문서를 넘긴다.
import { datasetLimitDefaults, type DatasetFormat, type DatasetMapping, type DatasetPreviewRequest, type DatasetPreviewResponse, type HuggingFaceSource } from "dualcontext_domain/common";
import { isAbort } from "../../../collect/abort/index.js";
import { guessMapping, toDocument } from "../../mapping/index.js";
import { ParseError, parseFile } from "../../parse/index.js";
import type { DatasetContext, DatasetDocument, ParsedRecord, ReadOptions, SourceFile } from "../../types.js";
import { type FileSource, sourceFiles, streamSourceFiles } from "../files/index.js";
import { describeTable } from "../table/index.js";
import { withStatementTimeout } from "../../../collect/timeout/index.js";

type SourcePreview = Omit<DatasetPreviewResponse, "chunks" | "stats" | "semantic" | "tokenizer" | "estimatedChunks">;
type Warning = DatasetPreviewResponse["warnings"][number];

export const defaultPreviewLimit = 20;
export const maxPreviewLimit = 200;
/** 응답에 보이는 글 값 하나의 상한(글자). */
const displayChars = 2_000;
/** 응답에 싣는 파일 목록 상한. */
const maxListedFiles = 100;
/** 경고 detail 에 적는 경로 수. */
const detailPaths = 10;

const cut = (text: string) => (text.length > displayChars ? `${text.slice(0, displayChars)}…` : text);

function displayRow(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) out[key] = typeof value === "string" ? cut(value) : value;
  return out;
}

function columnsOf(rows: Record<string, unknown>[]): string[] {
  const seen = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) seen.add(key);
  return [...seen];
}

function shown(documents: DatasetDocument[]): SourcePreview["documents"] {
  return documents.map((d) => ({ docId: d.docId, sourceId: d.sourceId, title: d.title, body: cut(d.body), embedText: cut(d.embedText) }));
}

function skipCollector() {
  const unsupported: string[] = [];
  const tooLarge: string[] = [];
  const onSkip: NonNullable<ReadOptions["onSkip"]> = (path, reason, detail) => {
    if (reason === "too-large") tooLarge.push(path);
    else unsupported.push(reason === "unsupported" ? path : `${path} (${reason}${detail ? `: ${detail}` : ""})`);
  };
  const warnings = (): Warning[] => [
    ...(unsupported.length > 0 ? [{ code: "unsupported-files" as const, detail: `${unsupported.length}: ${unsupported.slice(0, detailPaths).join(", ")}` }] : []),
    ...(tooLarge.length > 0 ? [{ code: "file-too-large" as const, detail: `${tooLarge.length}: ${tooLarge.slice(0, detailPaths).join(", ")}` }] : [])
  ];
  return { onSkip, warnings };
}

/**
 * 파일 출처(업로드 · 폴더 · HF 파일 직접 읽기)의 표본. 파일 목록은 한 번만 훑고, 표본이 limit 개를 넘으면 거기서 멈춘다(폴더 탐색도 멈춘다).
 * 끝까지 훑었으면 allFiles 에 전체 목록을 돌려준다(호출자가 다시 탐색하지 않고 예상 수를 센다). 도중에 멈췄으면 null — 전체 파일 수 · 예상 청크는 모른다.
 */
async function previewFiles(ctx: DatasetContext, source: FileSource, mappingInput: DatasetMapping | null | undefined, limit: number, signal?: AbortSignal) {
  const limits = datasetLimitDefaults;
  const skips = skipCollector();
  let truncatedFiles = false;
  const listedFiles: SourceFile[] = [];
  const parsed: { record: ParsedRecord; path: string }[] = [];
  let more = false;
  const listOptions = { limits, signal, onSkip: skips.onSkip, truncate: true, onTruncated: () => (truncatedFiles = true) };
  // 폴더만 흘려 읽는다(멈추면 탐색도 멈춤). 업로드 · HF 는 목록이 싸서 먼저 다 받는다(전체 수를 안다).
  const streaming = source.kind === "folder";
  const whole = streaming ? null : (await sourceFiles(ctx, source, listOptions)).files;
  read: for await (const file of whole ?? streamSourceFiles(ctx, source, listOptions)) {
    if (whole === null) listedFiles.push(file);
    if (file.format === null) {
      skips.onSkip(file.path, "unsupported");
      continue;
    }
    if (file.size > limits.maxFileBytes) {
      skips.onSkip(file.path, "too-large");
      continue;
    }
    try {
      for await (const record of parseFile(file, signal)) {
        if (parsed.length >= limit) {
          more = true;
          break read;
        }
        parsed.push({ record, path: file.path });
      }
    } catch (error) {
      if (isAbort(error) || !(error instanceof ParseError)) throw error;
      skips.onSkip(file.path, "parse-error", error.message);
    }
  }
  const rows = parsed.flatMap(({ record }) => (record.kind === "row" ? [record.values] : []));
  const columns = columnsOf(rows);
  const suggestedMapping = rows.length > 0 ? guessMapping(columns, rows) : null;
  const mapping = mappingInput ?? suggestedMapping;
  const documents = parsed.flatMap(({ record, path }) => toDocument(record, mapping, { path }) ?? []);
  const warnings: Warning[] = [
    ...skips.warnings(),
    ...(truncatedFiles ? [{ code: "too-many-files" as const, detail: String(limits.maxFolderFiles) }] : []),
    ...(more ? [{ code: "truncated-preview" as const, detail: String(limit) }] : [])
  ];
  const known = whole ?? listedFiles;
  const files: { path: string; size: number; format: DatasetFormat | null }[] = known.slice(0, maxListedFiles).map((f) => ({ path: f.path, size: f.size, format: f.format }));
  // 표본이 차서 멈췄으면(more) 뒤에 파일이 더 있을 수 있다: 전체 수는 모른다(null). 화면은 「알 수 없음」, 경고 truncated-preview 가 표본 상한을 알린다.
  const complete = !truncatedFiles && (!streaming || !more);
  const preview: SourcePreview = {
    tabular: rows.length > 0,
    columns,
    rows: rows.map(displayRow),
    files,
    totalFiles: complete ? known.length : null,
    totalRows: null,
    suggestedMapping,
    documents: shown(documents),
    warnings
  };
  return { preview, documents, allFiles: complete ? known : null };
}

/** HF: datasets-server 표본(빠르고 파일을 받지 않는다). 실패하면 파일을 직접 읽는다. */
async function previewHuggingFace(ctx: DatasetContext, source: HuggingFaceSource, mappingInput: DatasetMapping | null | undefined, limit: number, signal?: AbortSignal) {
  const config = source.config || "default";
  const splits = await ctx.hf.splits(source.repo, source.revision).catch(() => null);
  const notes: Warning[] = [];
  if (splits?.gated) notes.push({ code: "gated-dataset", detail: splits.access });
  if (splits !== null && !splits.parquet) notes.push({ code: "no-parquet" });
  const splitRows = splits?.configs.find((c) => c.config === config)?.splits.find((s) => s.split === source.split)?.rows ?? null;
  const totalRows = splitRows === null ? null : source.maxRows === null ? splitRows : Math.min(splitRows, source.maxRows);
  let sample: Awaited<ReturnType<typeof ctx.hf.preview>> | null = null;
  try {
    sample = await ctx.hf.preview({ dataset: source.repo, config, split: source.split, offset: 0, length: Math.min(limit, 100) });
  } catch (error) {
    if (isAbort(error)) throw error;
  }
  if (sample === null) {
    const fallback = await previewFiles(ctx, source, mappingInput, limit, signal);
    return { preview: { ...fallback.preview, totalRows, warnings: [...notes, ...fallback.preview.warnings] }, documents: fallback.documents };
  }
  const rows = sample.rows.slice(0, limit);
  const columns = sample.columns.length > 0 ? sample.columns.map((c) => c.name) : columnsOf(rows);
  const suggestedMapping = guessMapping(columns, rows);
  const mapping = mappingInput ?? suggestedMapping;
  const path = `${config}/${source.split}`;
  const documents = rows.flatMap((values, index) => toDocument({ kind: "row", index, values }, mapping, { path }) ?? []);
  const total = totalRows ?? sample.total;
  const preview: SourcePreview = {
    tabular: true,
    columns,
    rows: rows.map(displayRow),
    files: [],
    totalFiles: null,
    totalRows: total,
    suggestedMapping,
    documents: shown(documents),
    warnings: [...notes, ...(total !== null && total > rows.length ? [{ code: "truncated-preview" as const, detail: String(rows.length) }] : [])]
  };
  return { preview, documents };
}

/**
 * `POST /datasets/preview` 의 출처 부분: 표본 파일 · 행 · 자동 매핑 추정 · 매핑 적용 문서까지. 청킹 표본(chunks · stats · tokenizer · estimatedChunks)은
 * 호출자(admin/dataset-sources)가 `datasets/chunk` 로 채운다.
 */
export async function previewSource(
  ctx: DatasetContext,
  request: DatasetPreviewRequest,
  signal?: AbortSignal
): Promise<{ preview: SourcePreview; documents: DatasetDocument[]; /** 업로드 · 폴더를 끝까지 훑었을 때의 전체 파일 목록(예상 수를 다시 탐색 없이 센다). 아니면 null. */ allFiles: SourceFile[] | null }> {
  const limit = Math.min(maxPreviewLimit, Math.max(1, Math.trunc(request.limit ?? defaultPreviewLimit)));
  const source = request.source;
  if (source.kind === "table") {
    const info = await describeTable(ctx, source.table);
    const quoted = `"${info.table.replace(/"/g, '""')}"`;
    const { rows } = await withStatementTimeout(ctx.pool, (client) =>
      client.query<Record<string, unknown>>(`select id, source_id, title, left(body, ${displayChars}) as body from public.${quoted} order by id limit $1`, [limit])
    );
    return {
      preview: { tabular: true, columns: ["id", "source_id", "title", "body"], rows, files: [], totalFiles: null, totalRows: info.rows, suggestedMapping: null, documents: [], warnings: [] },
      documents: [],
      allFiles: null
    };
  }
  if (source.kind === "huggingface") return { ...(await previewHuggingFace(ctx, source, request.mapping, limit, signal)), allFiles: null };
  return previewFiles(ctx, source, request.mapping, limit, signal);
}
