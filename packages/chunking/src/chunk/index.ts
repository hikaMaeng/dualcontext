import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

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

/** 옵션이 성립하는지 검사한다. 문제가 있으면 사람이 읽을 이유(영문 개발자 메시지), 없으면 null. 예: overlapTokens >= maxTokens - reservedTokens. */
export function chunkOptionsProblem(options: ChunkOptions): string | null {
  throw new Error("not implemented: chunking/chunk");
}

/** 방식에 맞는 함수로 보낸다. 표 형태 데이터(행 하나)도 같은 함수로 부르며, 행 경계를 넘어 합치는 일은 호출자가 하지 않는다. */
export function chunkText(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  throw new Error("not implemented: chunking/chunk");
}