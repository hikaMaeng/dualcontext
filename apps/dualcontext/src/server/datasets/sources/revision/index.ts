// 출처 revision 고정(담당 C): 빌드가 시작할 때 한 번. 같은 revision 으로 다시 읽으면 같은 데이터를 보거나, 바뀌었으면 source-changed 로 멈춘다.
import { datasetLimitDefaults, type DatasetLimits, type DatasetSource, type SourceRevision } from "dualcontext_domain/common";
import type { DatasetContext } from "../../types.js";
import { readable, sha256Of, sourceFiles } from "../files/index.js";
import { describeTable } from "../table/index.js";

/**
 * HF commit sha, 업로드 · 폴더 파일 해시(경로 · 크기 · sha256), 테이블 행 수. 파일 출처는 읽을 파일만 해시를 재고(형식 미지원 · 상한 초과는 sha256 "")
 * 목록에는 모두 남긴다(재개 · 건너뜀 계산이 같은 목록을 본다).
 */
export async function resolveRevision(ctx: DatasetContext, source: DatasetSource, signal?: AbortSignal, limits: DatasetLimits = datasetLimitDefaults): Promise<SourceRevision> {
  if (source.kind === "table") return { kind: "table", rows: (await describeTable(ctx, source.table)).rows };
  const listed = await sourceFiles(ctx, source, { limits, signal });
  if (listed.huggingface) return { kind: "huggingface", sha: listed.huggingface.revision, parquet: listed.huggingface.parquet, files: listed.files.map((file) => file.path) };
  const files: { path: string; size: number; sha256: string }[] = [];
  for (const file of listed.files) files.push({ path: file.path, size: file.size, sha256: readable(file, limits) ? await sha256Of(file, signal) : "" });
  return { kind: "files", files };
}
