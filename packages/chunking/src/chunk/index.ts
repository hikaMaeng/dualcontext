import { chunkMarkdown } from "../markdown/index.js";
import { chunkNone } from "../none/index.js";
import { chunkRecursive } from "../recursive/index.js";
import { chunkByTokens } from "../token/index.js";
import type { ChunkMethod, ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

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

const methods: ChunkMethod[] = ["none", "token", "recursive", "markdown"];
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
  return null;
}

/** 방식에 맞는 함수로 보낸다. 표 형태 데이터(행 하나)도 같은 함수로 부르며, 행 경계를 넘어 합치는 일은 호출자가 하지 않는다. 옵션이 성립하지 않으면 던진다. */
export function chunkText(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  const problem = chunkOptionsProblem(options);
  if (problem) throw new Error(`invalid chunk options: ${problem}`);
  if (text.trim() === "") return { chunks: [], oversized: 0 };
  switch (options.method) {
    case "none":
      return chunkNone(text, options, counter);
    case "token":
      return chunkByTokens(text, options, counter);
    case "recursive":
      return chunkRecursive(text, options, counter);
    case "markdown":
      return chunkMarkdown(text, options, counter);
  }
}
