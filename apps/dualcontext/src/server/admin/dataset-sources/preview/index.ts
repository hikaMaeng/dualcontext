// `POST /datasets/preview` 의 청킹 표본(담당 C): 출처 표본(datasets/sources) + 토크나이저(datasets/tokenizer) + 청킹(datasets/chunk).
// 모델 토크나이저를 받지 못하면 경고와 함께 내장 토크나이저로 되돌린다(빌드는 이때 실패한다 — 미리보기만 되돌림).
// semantic 방식: 표본 앞쪽 문서 몇 개만 실제로 임베딩해 자르고(semanticSample* 상한), 나머지 표본은 문장 단위 수만 세어 출처 전체의 추가 임베딩을 추정한다.
// 임베딩이 실패하면 경고(semantic-failed)를 달고 표본을 recursive 로 보여 준다(빌드는 이때 embedding 으로 실패한다).
import { chunkOptionsProblem, defaultEmbedBatch } from "chunking";
import { datasetLimitDefaults, type DatasetChunking, type DatasetPreviewResponse, type DatasetSemanticPreview, type DatasetTokenizer } from "dualcontext_domain/common";
import { isAbort } from "../../../collect/abort/index.js";
import { chunkDocument, estimateSemanticInputs, tokenStats, type ChunkedDocument } from "../../../datasets/chunk/index.js";
import { createSentenceEmbedder } from "../../../datasets/chunk-embedder/index.js";
import { datasetModel, resolvedModelName } from "../../../datasets/embedding/index.js";
import { countDocuments, estimateDocuments, previewSource } from "../../../datasets/sources/index.js";
import { SourceError } from "../../../datasets/sources/errors/index.js";
import { counterFor, isApproximate } from "../../../datasets/tokenizer/index.js";
import type { DatasetContext, DatasetDocument } from "../../../datasets/types.js";
import type { DatasetPreviewInput } from "../schema.js";

/** 응답에 싣는 청크 표본 상한. 통계는 표본 문서 전체로 센다. */
const maxChunkSamples = 200;
/** semantic 미리보기에서 실제로 임베딩하는 표본 문서 수 · 문장 단위 수 상한(미리보기는 편집 중 0.5초마다 다시 돈다). 출발값. */
export const semanticSampleDocuments = 3;
export const semanticSampleUnits = 400;

export async function buildPreview(ctx: DatasetContext, request: DatasetPreviewInput, signal?: AbortSignal): Promise<DatasetPreviewResponse> {
  const chunking = request.chunking as DatasetChunking | undefined;
  if (chunking !== undefined) {
    const problem = chunkOptionsProblem({ ...chunking, reservedTokens: 0 });
    if (problem !== null) throw new SourceError("invalid-request", 400, `chunking: ${problem}`);
  }
  const { preview, documents, allFiles } = await previewSource(ctx, request, signal);
  if (chunking === undefined || request.source.kind === "table") return { ...preview, chunks: [], stats: null, semantic: null, tokenizer: null, estimatedChunks: null };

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
  const settings = { ...chunking, tokenizer };
  const semanticMode = chunking.method === "semantic";
  const started = Date.now();
  // semantic: 데이터셋 모델(빈 값이면 AI 서버 설정 모델)에 고정한 background 클라이언트. 요청이 끊기면 signal 로 멈춘다.
  const embedder = semanticMode
    ? createSentenceEmbedder(
        await datasetModel(ctx.model.forRun({ runKey: "dataset-preview", signal: signal ?? new AbortController().signal }), { model: request.embedding?.model ?? "" }, { background: true }),
        await resolvedModelName(ctx.model, { model: request.embedding?.model ?? "" }),
        embedding.documentPrefix
      )
    : null;

  const chunks: DatasetPreviewResponse["chunks"] = [];
  const counts: number[] = [];
  const failures: string[] = [];
  const totals = { oversized: 0, splitSentences: 0, midSentenceCuts: 0, noOverlapChunks: 0, documents: 0 };
  const semantic = { sampled: 0, units: 0, fallback: 0, inputsPerDoc: [] as number[] };
  let semanticFailed = false;

  const take = (result: ChunkedDocument) => {
    totals.documents++;
    totals.oversized += result.oversized;
    totals.splitSentences += result.splitSentences;
    totals.midSentenceCuts += result.midSentenceCuts;
    totals.noOverlapChunks += result.noOverlapChunks;
    for (const chunk of result.chunks) {
      counts.push(chunk.tokenCount);
      if (chunks.length < maxChunkSamples) chunks.push({ docId: chunk.docId, index: chunk.chunkIndex, text: chunk.embedText, tokens: chunk.tokenCount });
    }
  };
  const chunkOne = async (document: DatasetDocument, use: DatasetChunking, withEmbedder: boolean) => {
    try {
      take(await chunkDocument(document, use, embedding, counter, withEmbedder && embedder ? { embed: embedder.embed, ...(signal ? { signal } : {}) } : {}));
    } catch (error) {
      if (isAbort(error) || signal?.aborted) throw error;
      if (withEmbedder) throw error;
      failures.push(`${document.docId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  for (const document of documents) {
    if (!semanticMode) {
      await chunkOne(document, settings, false);
      continue;
    }
    const inputs = estimateSemanticInputs(document, settings, embedding, counter);
    semantic.inputsPerDoc.push(inputs);
    if (semanticFailed || semantic.sampled >= semanticSampleDocuments || (semantic.sampled > 0 && semantic.units + inputs > semanticSampleUnits)) continue;
    try {
      await chunkOne(document, settings, true);
      semantic.sampled++;
      semantic.units += inputs;
      if (inputs === 0) semantic.fallback++;
    } catch (error) {
      if (isAbort(error) || signal?.aborted) throw error;
      semanticFailed = true;
      warnings.push({ code: "semantic-failed", detail: error instanceof Error ? error.message : String(error) });
    }
  }
  if (semanticFailed) {
    // 임베딩을 못 하면 같은 표본을 recursive 로 보여 준다(문장 단위 보장은 그대로).
    chunks.length = 0;
    counts.length = 0;
    Object.assign(totals, { oversized: 0, splitSentences: 0, midSentenceCuts: 0, noOverlapChunks: 0, documents: 0 });
    for (const document of documents) await chunkOne(document, { ...settings, method: "recursive" }, false);
  }
  if (totals.oversized > 0) warnings.push({ code: "oversized-chunks", detail: String(totals.oversized) });
  if (totals.splitSentences > 0) warnings.push({ code: "split-sentences", detail: String(totals.splitSentences) });
  if (failures.length > 0) warnings.push({ code: "input-limit-exceeded", detail: failures.slice(0, 3).join("; ") });

  // 출처 전체 문서 수: 표본이 출처 전체면 그 수, 아니면 예상 수(출처를 다시 탐색하지 않는다):
  // 업로드 · 폴더는 미리보기가 끝까지 훑은 목록(allFiles)으로 세고, 폴더 탐색을 표본에서 멈췄으면(allFiles null) 모른다(null). HF 는 분할 행 수.
  let totalDocuments: number | null = documents.length;
  if (preview.warnings.some((w) => w.code === "truncated-preview" || w.code === "too-many-files")) {
    const estimate =
      request.source.kind === "huggingface"
        ? countDocuments(ctx, request.source, signal)
        : allFiles !== null && !preview.warnings.some((w) => w.code === "too-many-files")
          ? estimateDocuments(allFiles, datasetLimitDefaults, signal)
          : Promise.resolve(null);
    totalDocuments = await estimate.catch((error: unknown) => {
      if (isAbort(error)) throw error;
      return null;
    });
  }
  // 예상 청크: 청크를 만든 문서(semantic 이면 임베딩한 표본)의 문서당 청크 수 × 전체 문서 수. 표본이 전체이고 모두 잘랐으면 그대로.
  let estimatedChunks: number | null;
  if (totalDocuments === null) estimatedChunks = null;
  else if (totals.documents === 0) estimatedChunks = documents.length === 0 ? 0 : null;
  else if (totals.documents === totalDocuments) estimatedChunks = counts.length;
  else estimatedChunks = Math.round((counts.length / totals.documents) * totalDocuments);

  let semanticPreview: DatasetSemanticPreview | null = null;
  if (semanticMode && embedder) {
    const perDoc = semantic.inputsPerDoc;
    const mean = (values: number[]) => (values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length);
    const scale = totalDocuments === null ? null : totalDocuments;
    semanticPreview = {
      sampledDocuments: semanticFailed ? 0 : semantic.sampled,
      units: semantic.units,
      embedInputs: embedder.stats.sent,
      cachedInputs: embedder.stats.cached,
      embedCalls: embedder.stats.calls,
      ms: Date.now() - started,
      estimatedInputs: scale === null ? null : Math.round(mean(perDoc) * scale),
      estimatedCalls: scale === null ? null : Math.round(mean(perDoc.map((inputs) => Math.ceil(inputs / defaultEmbedBatch))) * scale),
      fallbackDocuments: semantic.fallback
    };
  }
  return {
    ...preview,
    warnings,
    chunks,
    stats: {
      documents: totals.documents,
      chunks: counts.length,
      tokens: tokenStats(counts),
      oversized: totals.oversized,
      splitSentences: totals.splitSentences,
      midSentenceCuts: totals.midSentenceCuts,
      noOverlapChunks: totals.noOverlapChunks
    },
    semantic: semanticPreview,
    tokenizer: { name: counter.name, approximate },
    estimatedChunks
  };
}
