// 데이터셋 문서 청킹(담당 A): DatasetDocument + 데이터셋 청킹 설정 → DatasetChunk[]. 순수 로직은 packages/chunking 이 갖고 여기서는 설정을 옮긴다.
// 문서 접두 문구의 토큰은 reservedTokens 로, 임베딩 입력 한도(inputLimit)는 maxTokens 상한으로 반영한다. 표 형태 행은 행 경계를 넘어 합치지 않는다
// (행 하나 = 문서 하나를 따로 청킹하므로 minTokens 합치기도 문서 안에서만 일어난다).
// semantic 방식은 문장 임베더(context.embed, datasets/chunk-embedder)가 있어야 한다: 임베딩 입력 한도는 청크 예산(아래 limit - 접두)으로 지킨다.
import { createHash } from "node:crypto";
import { chunkTextAsync, semanticInputEstimate, type ChunkMethod, type ChunkOptions, type SemanticStats, type SentenceEmbedder, type TokenCounter } from "chunking";
import { datasetSemanticDefaults, type DatasetChunking, type DatasetEmbedding, type DatasetTokenStats } from "dualcontext_domain/common";
import type { DatasetChunk, DatasetDocument } from "../types.js";

export type ChunkedDocument = {
  chunks: DatasetChunk[];
  /** none 방식에서 한도를 넘은 청크 수. */
  oversized: number;
  /** 홀로 한도를 넘어 가운데를 자른 문장 단위 수(recursive · markdown · semantic). */
  splitSentences: number;
  /** 문장 단위 경계가 아닌 청크 경계 수(token 은 고정 창이라 클 수 있다). */
  midSentenceCuts: number;
  /** 겹침을 설정했는데 앞 청크와 겹치지 않는 청크 수. */
  noOverlapChunks: number;
  /** semantic 방식의 계측(임베딩 글 · 요청 수 등). 다른 방식은 null. */
  semantic: SemanticStats | null;
};

/** semantic 방식의 실행 문맥. embed 가 없으면 semantic 은 던진다. */
export type ChunkContext = { embed?: SentenceEmbedder; signal?: AbortSignal; maxUnits?: number; batchSize?: number };

/** 접두 문구를 붙였을 때 한도를 넘으면 reservedTokens 를 늘려 다시 자르는 최대 횟수(토큰 수는 더해지지 않아 접두 + 청크가 각각의 합보다 클 수 있다). */
const PREFIX_RETRIES = 4;

/** 청크 하나의 내용 해시: 제목 · 본문 · 임베딩 글. 다시 동기화가 (doc_id, chunk_index) 와 함께 비교한다(같으면 벡터를 복사). */
const chunkHash = (title: string, body: string, embedText: string) => createHash("sha256").update(title).update("\u0000").update(body).update("\u0000").update(embedText).digest("hex");

/**
 * 같은 문서 · 설정 · 카운터(· semantic 이면 결정적 임베딩)면 같은 결과(빌드 재개 기준). markdown 방식은 document.markdown 이 아니면 recursive 로 처리한다.
 * - 자르는 글: embedText 가 비었거나 body 와 같으면 body 를 자르고 청크의 body = embedText = 청크 글.
 *   다르면(매핑으로 임베딩 글을 따로 정함) embedText 를 자르고 각 청크의 body 는 문서 body 전체다(검색되면 문서 내용을 싣는다).
 * - 한도: min(maxTokens, inputLimit) 에서 문서 접두 문구 토큰을 뺀 만큼. 접두 + 청크를 실제로 세어 한도 이하임을 확인한다.
 * - tokenCount 는 청크 글의 토큰 수(접두 제외).
 * 설정이 성립하지 않으면(예: 접두가 한도를 거의 다 씀) 던진다. semantic 의 임베딩 실패 · 취소도 그대로 던진다.
 */
export async function chunkDocument(
  document: DatasetDocument,
  chunking: DatasetChunking,
  embedding: Pick<DatasetEmbedding, "documentPrefix" | "inputLimit">,
  counter: TokenCounter,
  context: ChunkContext = {}
): Promise<ChunkedDocument> {
  const separate = document.embedText !== "" && document.embedText !== document.body;
  const source = separate ? document.embedText : document.body;
  const prefix = embedding.documentPrefix ?? "";
  const limit = embedding.inputLimit !== null && embedding.inputLimit > 0 ? Math.min(chunking.maxTokens, embedding.inputLimit) : chunking.maxTokens;
  const method: ChunkMethod = chunking.method === "markdown" && !document.markdown ? "recursive" : chunking.method;
  const withPrefix = (text: string) => (prefix === "" ? counter.count(text) : counter.count(prefix + text));
  let reservedTokens = prefix === "" ? 0 : counter.count(prefix);
  for (let attempt = 0; ; attempt++) {
    const options: ChunkOptions = {
      method,
      maxTokens: limit,
      overlapTokens: chunking.overlapTokens,
      minTokens: chunking.minTokens,
      headingPrefix: chunking.headingPrefix,
      stripFrontMatter: chunking.stripFrontMatter,
      reservedTokens,
      ...(method === "semantic" ? { semantic: chunking.semantic ?? datasetSemanticDefaults } : {})
    };
    const result = await chunkTextAsync(source, options, counter, context.embed, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.maxUnits !== undefined ? { maxUnits: context.maxUnits } : {}),
      ...(context.batchSize !== undefined ? { batchSize: context.batchSize } : {})
    });
    const semantic = "semantic" in result ? result.semantic : null;
    const measures = { splitSentences: result.splitSentences, midSentenceCuts: result.midSentenceCuts, noOverlapChunks: result.noOverlapChunks, semantic };
    const chunks = () => result.chunks.map((chunk) => toChunk(document, chunk.index, chunk.text, chunk.tokens, separate));
    if (method === "none") {
      const oversized = prefix === "" ? result.oversized : result.chunks.filter((chunk) => withPrefix(chunk.text) > limit).length;
      return { chunks: chunks(), oversized, ...measures };
    }
    const excess = prefix === "" ? 0 : result.chunks.reduce((most, chunk) => Math.max(most, withPrefix(chunk.text) - limit), 0);
    if (excess === 0 || attempt >= PREFIX_RETRIES) {
      if (excess > 0) throw new Error(`document prefix does not fit: chunk + prefix exceeds ${limit} tokens by ${excess}`);
      return { chunks: chunks(), oversized: 0, ...measures };
    }
    reservedTokens += excess;
  }
}

/**
 * semantic 방식으로 이 문서를 자를 때 청킹용 임베딩 글 수의 상한 추정(= 문장 단위 수, 임베딩 없이). 상한을 넘거나 3개 미만이면 0(recursive 로 처리).
 * 미리보기의 예상 추가 임베딩 호출 수에 쓴다. 한도 · 접두는 chunkDocument 의 첫 시도와 같게 맞춘다.
 */
export function estimateSemanticInputs(document: DatasetDocument, chunking: DatasetChunking, embedding: Pick<DatasetEmbedding, "documentPrefix" | "inputLimit">, counter: TokenCounter, maxUnits?: number): number {
  const separate = document.embedText !== "" && document.embedText !== document.body;
  const prefix = embedding.documentPrefix ?? "";
  const limit = embedding.inputLimit !== null && embedding.inputLimit > 0 ? Math.min(chunking.maxTokens, embedding.inputLimit) : chunking.maxTokens;
  const options: ChunkOptions = {
    method: "semantic",
    maxTokens: limit,
    overlapTokens: chunking.overlapTokens,
    minTokens: chunking.minTokens,
    headingPrefix: chunking.headingPrefix,
    stripFrontMatter: chunking.stripFrontMatter,
    reservedTokens: prefix === "" ? 0 : counter.count(prefix),
    semantic: chunking.semantic ?? datasetSemanticDefaults
  };
  return semanticInputEstimate(separate ? document.embedText : document.body, options, counter, maxUnits);
}

function toChunk(document: DatasetDocument, chunkIndex: number, text: string, tokens: number, separate: boolean): DatasetChunk {
  const body = separate ? document.body : text;
  return { docId: document.docId, sourceId: document.sourceId, chunkIndex, title: document.title, body, embedText: text, tokenCount: tokens, contentHash: chunkHash(document.title, body, text) };
}

/** 토큰 분포(미리보기 · 빌드 보고). 빈 배열이면 null. 백분위는 최근접 순위(nearest-rank), 평균은 소수 첫째 자리까지. */
export function tokenStats(counts: number[]): DatasetTokenStats | null {
  if (counts.length === 0) return null;
  const sorted = [...counts].sort((a, b) => a - b);
  const rank = (percent: number) => sorted[Math.max(0, Math.ceil((percent / 100) * sorted.length) - 1)];
  const mean = sorted.reduce((total, count) => total + count, 0) / sorted.length;
  return { min: sorted[0], max: sorted[sorted.length - 1], mean: Math.round(mean * 10) / 10, p50: rank(50), p95: rank(95) };
}
