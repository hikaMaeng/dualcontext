// 데이터셋 문서 청킹(담당 A): DatasetDocument + 데이터셋 청킹 설정 → DatasetChunk[]. 순수 로직은 packages/chunking 이 갖고 여기서는 설정을 옮긴다.
// 문서 접두 문구의 토큰은 reservedTokens 로, 임베딩 입력 한도(inputLimit)는 maxTokens 상한으로 반영한다. 표 형태 행은 행 경계를 넘어 합치지 않는다
// (행 하나 = 문서 하나를 따로 청킹하므로 minTokens 합치기도 문서 안에서만 일어난다).
import { createHash } from "node:crypto";
import { chunkText, type ChunkMethod, type ChunkOptions, type TokenCounter } from "chunking";
import type { DatasetChunking, DatasetEmbedding, DatasetTokenStats } from "dualcontext_domain/common";
import type { DatasetChunk, DatasetDocument } from "../types.js";

export type ChunkedDocument = { chunks: DatasetChunk[]; /** none 방식에서 한도를 넘은 청크 수. */ oversized: number };

/** 접두 문구를 붙였을 때 한도를 넘으면 reservedTokens 를 늘려 다시 자르는 최대 횟수(토큰 수는 더해지지 않아 접두 + 청크가 각각의 합보다 클 수 있다). */
const PREFIX_RETRIES = 4;

/** 청크 하나의 내용 해시: 제목 · 본문 · 임베딩 글. 다시 동기화가 (doc_id, chunk_index) 와 함께 비교한다(같으면 벡터를 복사). */
const chunkHash = (title: string, body: string, embedText: string) => createHash("sha256").update(title).update("\u0000").update(body).update("\u0000").update(embedText).digest("hex");

/**
 * 같은 문서 · 설정 · 카운터면 같은 결과(빌드 재개 기준). markdown 방식은 document.markdown 이 아니면 recursive 로 처리한다.
 * - 자르는 글: embedText 가 비었거나 body 와 같으면 body 를 자르고 청크의 body = embedText = 청크 글.
 *   다르면(매핑으로 임베딩 글을 따로 정함) embedText 를 자르고 각 청크의 body 는 문서 body 전체다(검색되면 문서 내용을 싣는다).
 * - 한도: min(maxTokens, inputLimit) 에서 문서 접두 문구 토큰을 뺀 만큼. 접두 + 청크를 실제로 세어 한도 이하임을 확인한다.
 * - tokenCount 는 청크 글의 토큰 수(접두 제외).
 * 설정이 성립하지 않으면(예: 접두가 한도를 거의 다 씀) 던진다.
 */
export function chunkDocument(document: DatasetDocument, chunking: DatasetChunking, embedding: Pick<DatasetEmbedding, "documentPrefix" | "inputLimit">, counter: TokenCounter): ChunkedDocument {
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
      reservedTokens
    };
    const result = chunkText(source, options, counter);
    if (method === "none") {
      const oversized = prefix === "" ? result.oversized : result.chunks.filter((chunk) => withPrefix(chunk.text) > limit).length;
      return { chunks: result.chunks.map((chunk) => toChunk(document, chunk.index, chunk.text, chunk.tokens, separate)), oversized };
    }
    const excess = prefix === "" ? 0 : result.chunks.reduce((most, chunk) => Math.max(most, withPrefix(chunk.text) - limit), 0);
    if (excess === 0 || attempt >= PREFIX_RETRIES) {
      if (excess > 0) throw new Error(`document prefix does not fit: chunk + prefix exceeds ${limit} tokens by ${excess}`);
      return { chunks: result.chunks.map((chunk) => toChunk(document, chunk.index, chunk.text, chunk.tokens, separate)), oversized: 0 };
    }
    reservedTokens += excess;
  }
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
