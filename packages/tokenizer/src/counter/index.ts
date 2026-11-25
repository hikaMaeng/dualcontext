import { buildMergeTable, countMerged } from "../bpe/index.js";
import { splitPieces } from "../pretokenize/index.js";

export type TokenCounter = {
  /** 토크나이저 이름(측정 기록에 남긴다). */
  name: string;
  /** 글의 토큰 수. 대화 템플릿 · BOS 같은 서버가 덧붙이는 토큰은 세지 않는다. */
  count: (text: string) => number;
};

/**
 * 조각별 토큰 수 캐시. 키: 사전 분리 조각 글자열. 범위 · 수명: 카운터 하나(프로세스에서 하나를 오래 쓴다).
 * 상한: CACHE_ENTRIES 개이고 조각 길이 CACHE_PIECE_CHARS 이하만 담는다. 비우는 쪽: 꽉 차면 통째로 비운다.
 */
export const CACHE_ENTRIES = 100_000;
export const CACHE_PIECE_CHARS = 32;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function createCounter(options: { name: string; merges: string[]; specials: string[] }): TokenCounter {
  const table = buildMergeTable(options.merges);
  const encoder = new TextEncoder();
  const cache = new Map<string, number>();
  // 특수 토큰은 글 그대로 한 토큰이다. 긴 것부터 맞춘다.
  const specials = options.specials.length > 0 ? new RegExp(`(${[...options.specials].sort((a, b) => b.length - a.length).map(escape).join("|")})`) : null;

  const countPlain = (text: string) => {
    let total = 0;
    for (const piece of splitPieces(text.normalize("NFC"))) {
      let tokens = cache.get(piece);
      if (tokens === undefined) {
        tokens = countMerged(table, encoder.encode(piece));
        if (piece.length <= CACHE_PIECE_CHARS) {
          if (cache.size >= CACHE_ENTRIES) cache.clear();
          cache.set(piece, tokens);
        }
      }
      total += tokens;
    }
    return total;
  };

  return {
    name: options.name,
    count(text) {
      if (text === "") return 0;
      if (!specials) return countPlain(text);
      // 캡처 그룹으로 나누면 홀수 칸이 특수 토큰이다.
      return text.split(specials).reduce((total, part, index) => total + (index % 2 === 1 ? 1 : countPlain(part)), 0);
    }
  };
}
