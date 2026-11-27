// 시험 전용(서버 코드가 가져오지 않는다): 출처 시험의 가짜 컨텍스트 · 모의 HF 클라이언트 · 문서 수집.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DatasetSource, HfPreviewResponse, HfSplitsResponse } from "dualcontext_domain/common";
import { datasetLimitDefaults, type DatasetLimits, type DatasetMapping, type SourceRevision } from "dualcontext_domain/common";
import type { HfClient } from "../../../huggingface/index.js";
import type { DatasetContext, DatasetDocument } from "../../types.js";
import { readDocuments } from "../read/index.js";

export type MockHfFile = { path: string; bytes: Uint8Array };

/** 메모리 파일을 내주는 모의 HF 클라이언트. calls 에 호출을 남긴다(revision 고정 · 구간 읽기 확인). */
export function mockHf(input: { revision: string; parquet: boolean; files: MockHfFile[]; splits?: Partial<HfSplitsResponse>; preview?: HfPreviewResponse | Error; gated?: boolean }) {
  const calls: { datasetFiles: (string | undefined)[]; range: [string, number, number][]; stream: string[] } = { datasetFiles: [], range: [], stream: [] };
  const byUrl = new Map(input.files.map((file) => [`https://hf.test/${file.path}`, file.bytes]));
  const fail = async (): Promise<never> => {
    throw new Error("not used in this test");
  };
  const hf: HfClient = {
    hasToken: async () => false,
    fetch: fail,
    whoami: fail,
    search: fail,
    splits: async (dataset) => ({ dataset, revision: input.revision, access: "public", gated: input.gated ?? false, license: null, parquet: input.parquet, configs: [], ...input.splits }),
    preview: async () => {
      if (input.preview === undefined || input.preview instanceof Error) throw input.preview ?? new Error("no preview");
      return input.preview;
    },
    datasetFiles: async (source) => {
      calls.datasetFiles.push(source.revision);
      return { revision: source.revision ?? input.revision, parquet: input.parquet, license: "mit", gated: input.gated ?? false, files: [...input.files].reverse().map((file) => ({ path: file.path, url: `https://hf.test/${file.path}`, size: file.bytes.byteLength })) };
    },
    range: async (url, start, end) => {
      calls.range.push([url, start, end]);
      return (byUrl.get(url) as Uint8Array).slice(start, end).buffer as ArrayBuffer;
    },
    stream: async function* (url) {
      calls.stream.push(url);
      const bytes = byUrl.get(url) as Uint8Array;
      for (let at = 0; at < bytes.byteLength; at += 64) yield bytes.subarray(at, at + 64);
    },
    modelJson: fail
  };
  return { hf, calls };
}

/** 임시 데이터 볼륨과 가짜 컨텍스트(pool 은 쓰지 않는다 — 업로드 청소의 참조 조회만 빈 결과). */
export async function tempVolume(hf?: HfClient) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dsc-src-"));
  const ctx = { dataDir, pool: { query: async () => ({ rows: [] }) }, hf } as unknown as DatasetContext;
  return { ctx, dataDir, done: () => rm(dataDir, { recursive: true, force: true }) };
}

/** readDocuments 결과와 건너뜀을 모은다. */
export async function readAll(
  ctx: DatasetContext,
  source: DatasetSource,
  options: { mapping?: DatasetMapping | null; revision?: SourceRevision | null; afterDocId?: string; limits?: Partial<DatasetLimits> } = {}
): Promise<{ docs: DatasetDocument[]; skipped: [string, string][] }> {
  const docs: DatasetDocument[] = [];
  const skipped: [string, string][] = [];
  for await (const doc of readDocuments(
    ctx,
    { source, mapping: options.mapping ?? null, revision: options.revision ?? null },
    { limits: { ...datasetLimitDefaults, ...options.limits }, ...(options.afterDocId !== undefined ? { afterDocId: options.afterDocId } : {}), onSkip: (p, reason) => skipped.push([p, reason]) }
  )) {
    docs.push(doc);
  }
  return { docs, skipped };
}
