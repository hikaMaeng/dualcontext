// 출처 진입점(담당 C): 출처 종류마다 sources/<kind>/ 가 파일 · 행을 내놓고, parse · mapping 을 거쳐 DatasetDocument 로 만든다.
import type { DatasetMapping, DatasetPreviewRequest, DatasetPreviewResponse, DatasetSource, SourceRevision } from "dualcontext_domain/common";
import type { DatasetContext, DatasetDocument, ReadOptions } from "../types.js";

/**
 * 출처의 문서를 항상 같은 순서로 스트리밍한다(빌드가 소비한다). table 출처는 문서를 내놓지 않는다(빌드가 기존 테이블을 그대로 쓴다):
 * 부르면 오류. revision 을 주면 그 revision 의 데이터를 읽는다(HF sha · 파일 해시 확인).
 */
export function readDocuments(ctx: DatasetContext, input: { source: DatasetSource; mapping: DatasetMapping | null; revision: SourceRevision | null }, options: ReadOptions): AsyncIterable<DatasetDocument> {
  throw new Error("not implemented: datasets/sources/readDocuments");
}

/** 빌드 시작 때 출처 revision 을 고정한다: HF commit sha, 업로드 · 폴더 파일 해시(경로 · 크기 · sha256), 테이블 행 수. */
export async function resolveRevision(ctx: DatasetContext, source: DatasetSource, signal?: AbortSignal): Promise<SourceRevision> {
  throw new Error("not implemented: datasets/sources/resolveRevision");
}

/** 예상 문서 수(진행률 · 상한 사전 검사). 모르면 null. */
export async function countDocuments(ctx: DatasetContext, source: DatasetSource, signal?: AbortSignal): Promise<number | null> {
  throw new Error("not implemented: datasets/sources/countDocuments");
}

/**
 * `POST /datasets/preview` 의 출처 부분: 표본 파일 · 행 · 자동 매핑 추정 · 매핑 적용 문서까지. 청킹 표본(chunks · stats · tokenizer · estimatedChunks)은
 * 호출자(admin/dataset-sources)가 `datasets/chunk` 로 채운다.
 */
export async function previewSource(ctx: DatasetContext, request: DatasetPreviewRequest, signal?: AbortSignal): Promise<{ preview: Omit<DatasetPreviewResponse, "chunks" | "stats" | "tokenizer" | "estimatedChunks">; documents: DatasetDocument[] }> {
  throw new Error("not implemented: datasets/sources/previewSource");
}
