// datasets-server 응답 → 내부 모양(순수). 2026-11-27 공개 읽기 전용 호출로 확인한 모양:
//   /splits?dataset=   { splits[{dataset, config, split}], pending[], failed[] }
//   /size?dataset=     { size{ splits[{config, split, num_rows}] }, partial }
//   /parquet?dataset=  { parquet_files[{config, split, url, filename, size}], partial }
//                      url 예: https://huggingface.co/datasets/<repo>/resolve/refs%2Fconvert%2Fparquet/<config>/<split>/0000.parquet
//   /rows?dataset=&config=&split=&offset=&length=(≤100)
//                      { features[{feature_idx, name, type{dtype?, _type}}], rows[{row_idx, row, truncated_cells[]}], num_rows_total, num_rows_per_page, partial }
import type { HfPreviewResponse } from "dualcontext_domain/common";

type Raw = Record<string, unknown>;
const record = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

export type ViewerSplit = { config: string; split: string };
export type ViewerParquetFile = { config: string; split: string; url: string; size: number };

export function toSplits(value: unknown): ViewerSplit[] {
  return list(record(value).splits)
    .map(record)
    .filter((item) => text(item.config) && text(item.split))
    .map((item) => ({ config: item.config as string, split: item.split as string }));
}

/** `config\u0000split` → 행 수. */
export function toSizes(value: unknown): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const item of list(record(record(value).size).splits).map(record)) {
    if (text(item.config) && text(item.split) && typeof item.num_rows === "number") sizes.set(`${item.config}\u0000${item.split}`, item.num_rows);
  }
  return sizes;
}

export function toParquetFiles(value: unknown): ViewerParquetFile[] {
  return list(record(value).parquet_files)
    .map(record)
    .filter((item) => text(item.config) && text(item.split) && text(item.url))
    .map((item) => ({ config: item.config as string, split: item.split as string, url: item.url as string, size: Number(item.size ?? 0) || 0 }));
}

/** 특성 타입 이름: Value 는 dtype(string · int64 …), 나머지는 _type(ClassLabel · Sequence · Image …), 배열 표기는 list. */
export function featureType(type: unknown): string {
  if (Array.isArray(type)) return "list";
  const raw = record(type);
  return text(raw.dtype) ?? text(raw._type) ?? "unknown";
}

export function toPreview(value: unknown, offset: number): HfPreviewResponse {
  const raw = record(value);
  const rows = list(raw.rows).map(record);
  return {
    columns: list(raw.features).map(record).filter((item) => text(item.name)).map((item) => ({ name: item.name as string, type: featureType(item.type) })),
    rows: rows.map((item) => record(item.row)),
    offset,
    total: typeof raw.num_rows_total === "number" ? raw.num_rows_total : null,
    truncated: raw.partial === true || rows.some((item) => list(item.truncated_cells).length > 0)
  };
}

const convertMarker = "/resolve/refs%2Fconvert%2Fparquet/";

/** 변환본 주소에서 브랜치 뒤 경로(`<config>/<split>/0000.parquet`). 모양이 다르면 null. */
export function convertedPath(url: string): string | null {
  const at = url.indexOf(convertMarker);
  if (at < 0) return null;
  const rest = url.slice(at + convertMarker.length).split("?")[0];
  try {
    return rest.split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}
