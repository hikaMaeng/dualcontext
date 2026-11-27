// 출처 미리보기(담당 C): `POST /datasets/preview` 의 출처 부분. 저장하지 않고 앞부분만 읽는다(표본 문서 limit 개 + 1 로 더 있는지 판단).
// HF 는 datasets-server 표본(/rows)을 먼저 쓰고, 못 쓰면 파일을 직접 읽는다. 응답의 큰 값은 잘라 보이고(displayChars), 청킹 표본에는 자르지 않은 문서를 넘긴다.
import { datasetLimitDefaults, type DatasetFormat, type DatasetMapping, type DatasetPreviewRequest, type DatasetPreviewResponse, type HuggingFaceSource } from "dualcontext_domain/common";
import { isAbort } from "../../../collect/abort/index.js";
import { guessMapping, toDocument } from "../../mapping/index.js";
import { ParseError, parseFile } from "../../parse/index.js";
import type { DatasetContext, DatasetDocument, ParsedRecord, ReadOptions } from "../../types.js";
import { type FileSource, sourceFiles } from "../files/index.js";
import { describeTable } from "../table/index.js";
import { withStatementTimeout } from "../../../collect/timeout/index.js";

type SourcePreview = Omit<DatasetPreviewResponse, "chunks" | "stats" | "tokenizer" | "estimatedChunks">;
type Warning = DatasetPreviewResponse["warnings"][number];

export const defaultPreviewLimit = 20;
export const maxPreviewLimit = 200;
/** 응답에 보이는 글 값 하나의 상한(글자). */
const displayChars = 2_000;
/** 응답에 싣는 파일 목록 상한. */
const listedFiles = 100;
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

/** 파일 출처(업로드 · 폴더 · HF 파일 직접 읽기)의 표본. */
async function previewFiles(ctx: DatasetContext, source: FileSource, mappingInput: DatasetMapping | null | undefined, limit: number, signal?: AbortSignal) {
  const limits = datasetLimitDefaults;
  const skips = skipCollector();
  let truncatedFiles = false;
  const listed = await sourceFiles(ctx, source, { limits, signal, onSkip: skips.onSkip, truncate: true, onTruncated: () => (truncatedFiles = true) });
  const parsed: { record: ParsedRecord; path: string }[] = [];
  let more = false;
  read: for (const file of listed.files) {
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
  const files: { path: string; size: number; format: DatasetFormat | null }[] = listed.files.slice(0, listedFiles).map((f) => ({ path: f.path, size: f.size, format: f.format }));
  const preview: SourcePreview = {
    tabular: rows.length > 0,
    columns,
    rows: rows.map(displayRow),
    files,
    totalFiles: truncatedFiles ? null : listed.files.length,
    totalRows: null,
    suggestedMapping,
    documents: shown(documents),
    warnings
  };
  return { preview, documents };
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
export async function previewSource(ctx: DatasetContext, request: DatasetPreviewRequest, signal?: AbortSignal): Promise<{ preview: SourcePreview; documents: DatasetDocument[] }> {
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
      documents: []
    };
  }
  if (source.kind === "huggingface") return previewHuggingFace(ctx, source, request.mapping, limit, signal);
  const { preview, documents } = await previewFiles(ctx, source, request.mapping, limit, signal);
  return { preview, documents };
}
