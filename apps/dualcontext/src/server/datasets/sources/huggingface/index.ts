// Hugging Face 출처(담당 C): server/huggingface 클라이언트(담당 B)의 datasetFiles · range · stream 으로 Parquet 변환본(없으면 원본 파일)을 읽는다.
import type { HuggingFaceSource } from "dualcontext_domain/common";
import type { DatasetContext, SourceFile } from "../../types.js";

/** revision 고정된 분할의 파일들. Parquet 은 slice(HTTP Range)로, 원본 JSONL · CSV 는 stream 으로 읽는다. */
export async function huggingFaceFiles(ctx: DatasetContext, source: HuggingFaceSource, revision: string | undefined, signal?: AbortSignal): Promise<{ revision: string; parquet: boolean; files: SourceFile[] }> {
  throw new Error("not implemented: datasets/sources/huggingface");
}
