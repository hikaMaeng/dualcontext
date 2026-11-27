import { chunkMarkdown } from "../markdown/index.js";
import { chunkNone } from "../none/index.js";
import { chunkRecursive } from "../recursive/index.js";
import { chunkSemantic, semanticOptionsProblem } from "../semantic/index.js";
import { chunkByTokens } from "../token/index.js";
import type { ChunkMethod, ChunkOptions, ChunkResult, SemanticChunkResult, SemanticControl, SentenceEmbedder, TokenCounter } from "../types/index.js";

/** 출발값(설계 문서의 기본값, 측정값 아님). */
export const defaultChunkOptions: ChunkOptions = {
  method: "recursive",
  maxTokens: 512,
  overlapTokens: 64,
  minTokens: 0,
  headingPrefix: true,
  stripFrontMatter: true,
  reservedTokens: 0
};

/**
 * 청크 본문 몫(maxTokens - reservedTokens)의 하한. 한 코드 포인트는 바이트 BPE 에서 최대 4토큰이고, 마크다운 제목 경로는 몫의 절반까지만 붙으므로
 * 8 이상이면 어떤 글자도 한도 안에 든다(토큰 상한 불변 조건이 예외 없이 성립한다).
 */
export const minChunkBudget = 8;

const methods: ChunkMethod[] = ["none", "token", "recursive", "markdown", "semantic"];
const emptyResult = (): ChunkResult => ({ chunks: [], oversized: 0, splitSentences: 0, midSentenceCuts: 0, noOverlapChunks: 0 });
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** 옵션이 성립하는지 검사한다. 문제가 있으면 사람이 읽을 이유(영문 개발자 메시지), 없으면 null. 예: overlapTokens >= maxTokens - reservedTokens. */
export function chunkOptionsProblem(options: ChunkOptions): string | null {
  if (!methods.includes(options.method)) return `method must be one of ${methods.join(", ")}`;
  for (const key of ["maxTokens", "overlapTokens", "minTokens", "reservedTokens"] as const) {
    if (!isCount(options[key])) return `${key} must be a non-negative integer`;
  }
  for (const key of ["headingPrefix", "stripFrontMatter"] as const) {
    if (typeof options[key] !== "boolean") return `${key} must be a boolean`;
  }
  const budget = options.maxTokens - options.reservedTokens;
  if (budget < minChunkBudget) return `maxTokens - reservedTokens must be at least ${minChunkBudget} (got ${budget})`;
  if (options.method === "none") return null;
  if (options.overlapTokens >= budget) return `overlapTokens must be less than maxTokens - reservedTokens (${budget})`;
  if (options.minTokens > budget) return `minTokens must not exceed maxTokens - reservedTokens (${budget})`;
  if (options.method === "semantic" && options.semantic !== undefined) return semanticOptionsProblem(options.semantic);
  return null;
}

/**
 * 방식에 맞는 함수로 보낸다(동기 방식만). 표 형태 데이터(행 하나)도 같은 함수로 부르며, 행 경계를 넘어 합치는 일은 호출자가 하지 않는다.
 * 옵션이 성립하지 않으면 던진다. semantic 은 임베딩이 필요해 chunkTextAsync 로만 부른다(여기서는 던진다).
 */
export function chunkText(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  const problem = chunkOptionsProblem(options);
  if (problem) throw new Error(`invalid chunk options: ${problem}`);
  if (text.trim() === "") return emptyResult();
  switch (options.method) {
    case "none":
      return chunkNone(text, options, counter);
    case "token":
      return chunkByTokens(text, options, counter);
    case "recursive":
      return chunkRecursive(text, options, counter);
    case "markdown":
      return chunkMarkdown(text, options, counter);
    case "semantic":
      throw new Error("semantic chunking needs an embedder: use chunkTextAsync");
  }
}

/**
 * 모든 방식(semantic 포함). semantic 이면 embed 가 있어야 하고 결과에 semantic 계측이 붙는다. 다른 방식은 chunkText 와 같다.
 */
export async function chunkTextAsync(
  text: string,
  options: ChunkOptions,
  counter: TokenCounter,
  embed?: SentenceEmbedder,
  control?: SemanticControl
): Promise<ChunkResult | SemanticChunkResult> {
  if (options.method !== "semantic") return chunkText(text, options, counter);
  const problem = chunkOptionsProblem(options);
  if (problem) throw new Error(`invalid chunk options: ${problem}`);
  if (!embed) throw new Error("semantic chunking needs an embedder");
  if (text.trim() === "") return { ...emptyResult(), semantic: { units: 0, embedInputs: 0, embedCalls: 0, breakpoints: 0, threshold: null, fallback: null } };
  return chunkSemantic(text, options, counter, embed, control);
}
