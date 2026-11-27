// `POST /datasets/preview` 의 청킹 표본(담당 C): 출처 표본(datasets/sources) + 토크나이저(datasets/tokenizer) + 청킹(datasets/chunk).
// 모델 토크나이저를 받지 못하면 경고와 함께 내장 토크나이저로 되돌린다(빌드는 이때 실패한다 — 미리보기만 되돌림).
import { chunkOptionsProblem } from "chunking";
import { datasetLimitDefaults, type DatasetPreviewResponse, type DatasetTokenizer } from "dualcontext_domain/common";
import { isAbort } from "../../../collect/abort/index.js";
import { chunkDocument, tokenStats } from "../../../datasets/chunk/index.js";
import { countDocuments, estimateDocuments, previewSource } from "../../../datasets/sources/index.js";
import { SourceError } from "../../../datasets/sources/errors/index.js";
import { counterFor, isApproximate } from "../../../datasets/tokenizer/index.js";
import type { DatasetContext } from "../../../datasets/types.js";
import type { DatasetPreviewInput } from "../schema.js";

/** 응답에 싣는 청크 표본 상한. 통계는 표본 문서 전체로 센다. */
const maxChunkSamples = 200;

export async function buildPreview(ctx: DatasetContext, request: DatasetPreviewInput, signal?: AbortSignal): Promise<DatasetPreviewResponse> {
  const chunking = request.chunking;
  if (chunking !== undefined) {
    const problem = chunkOptionsProblem({ ...chunking, reservedTokens: 0 });
    if (problem !== null) throw new SourceError("invalid-request", 400, `chunking: ${problem}`);
  }
  const { preview, documents, allFiles } = await previewSource(ctx, request, signal);
  if (chunking === undefined || request.source.kind === "table") return { ...preview, chunks: [], stats: null, tokenizer: null, estimatedChunks: null };

  const warnings = [...preview.warnings];
  let tokenizer: DatasetTokenizer = chunking.tokenizer;
  let counter;
  try {
    counter = await counterFor(ctx.hf, tokenizer, signal);
  } catch (error) {
    if (isAbort(error) || tokenizer.kind === "builtin") throw error;
    warnings.push({ code: "approximate-tokenizer", detail: `tokenizer unavailable: ${error instanceof Error ? error.message : String(error)}` });
    tokenizer = { kind: "builtin" };
    counter = await counterFor(ctx.hf, tokenizer, signal);
  }
  const approximate = isApproximate(tokenizer, request.embedding?.model ?? "");
  if (approximate && !warnings.some((w) => w.code === "approximate-tokenizer")) warnings.push({ code: "approximate-tokenizer" });

  const embedding = { documentPrefix: request.embedding?.documentPrefix ?? "", inputLimit: request.embedding?.inputLimit ?? null };
  const chunks: DatasetPreviewResponse["chunks"] = [];
  const counts: number[] = [];
  const failures: string[] = [];
  let oversized = 0;
  for (const document of documents) {
    try {
      const result = chunkDocument(document, { ...chunking, tokenizer }, embedding, counter);
      oversized += result.oversized;
      for (const chunk of result.chunks) {
        counts.push(chunk.tokenCount);
        if (chunks.length < maxChunkSamples) chunks.push({ docId: chunk.docId, index: chunk.chunkIndex, text: chunk.embedText, tokens: chunk.tokenCount });
      }
    } catch (error) {
      failures.push(`${document.docId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (oversized > 0) warnings.push({ code: "oversized-chunks", detail: String(oversized) });
  if (failures.length > 0) warnings.push({ code: "input-limit-exceeded", detail: failures.slice(0, 3).join("; ") });

  // 표본이 출처 전체면 청크 수 그대로, 아니면 표본 비율 × 예상 문서 수. 예상 수는 출처를 다시 탐색하지 않는다:
  // 업로드 · 폴더는 미리보기가 끝까지 훑은 목록(allFiles)으로 세고, 폴더 탐색을 표본에서 멈췄으면(allFiles null) 모른다(null). HF 는 분할 행 수.
  let estimatedChunks: number | null = counts.length;
  if (preview.warnings.some((w) => w.code === "truncated-preview" || w.code === "too-many-files")) {
    const estimate =
      request.source.kind === "huggingface"
        ? countDocuments(ctx, request.source, signal)
        : allFiles !== null && !preview.warnings.some((w) => w.code === "too-many-files")
          ? estimateDocuments(allFiles, datasetLimitDefaults, signal)
          : Promise.resolve(null);
    const total = await estimate.catch((error: unknown) => {
      if (isAbort(error)) throw error;
      return null;
    });
    estimatedChunks = total !== null && documents.length > 0 ? Math.round((counts.length / documents.length) * total) : null;
  }
  return {
    ...preview,
    warnings,
    chunks,
    stats: { documents: documents.length, chunks: counts.length, tokens: tokenStats(counts), oversized },
    tokenizer: { name: counter.name, approximate },
    estimatedChunks
  };
}
