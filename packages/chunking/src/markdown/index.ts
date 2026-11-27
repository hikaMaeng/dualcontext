import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

/**
 * 마크다운: (stripFrontMatter 면 front matter 제거) → 제목에서 먼저 끊고 각 절을 재귀 분할한다. 코드 펜스 안에서는 제목으로 보지 않고
 * 가능하면 펜스를 쪼개지 않는다. headingPrefix 면 상위 제목 경로를 청크 앞에 붙이고 그 토큰도 maxTokens 에 포함한다.
 */
export function chunkMarkdown(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  throw new Error("not implemented: chunking/markdown");
}