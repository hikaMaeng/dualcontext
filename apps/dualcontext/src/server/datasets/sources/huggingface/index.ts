// Hugging Face 출처(담당 C): server/huggingface 클라이언트(담당 B)의 datasetFiles · range · stream 으로 Parquet 변환본(없으면 원본 파일)을 읽는다.
// 파일 순서는 저장소 경로(UTF-16 코드 단위) 순으로 고정한다(클라이언트 응답 순서와 무관하게 빌드 재개가 같은 순서를 본다).
import type { HuggingFaceSource } from "dualcontext_domain/common";
import { formatOf } from "../../parse/index.js";
import type { DatasetContext, SourceFile } from "../../types.js";

/** revision 고정된 분할의 파일들. Parquet 은 slice(HTTP Range)로, 원본 JSONL · CSV 는 stream 으로 읽는다. license · gated 는 미리보기 안내용. */
export async function huggingFaceFiles(
  ctx: DatasetContext,
  source: HuggingFaceSource,
  revision: string | undefined,
  signal?: AbortSignal
): Promise<{ revision: string; parquet: boolean; files: SourceFile[]; license: string | null; gated: boolean }> {
  const result = await ctx.hf.datasetFiles({ repo: source.repo, config: source.config || "default", split: source.split, ...((revision ?? source.revision) ? { revision: revision ?? source.revision } : {}) }, signal);
  const sorted = [...result.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const files = sorted.map(
    (file): SourceFile => ({
      path: file.path,
      size: file.size,
      format: result.parquet ? "parquet" : formatOf(file.path),
      stream: (inner) => ctx.hf.stream(file.url, inner),
      slice: (start, end, inner) => ctx.hf.range(file.url, start, end, inner)
    })
  );
  return { revision: result.revision, parquet: result.parquet, files, license: result.license, gated: result.gated };
}
