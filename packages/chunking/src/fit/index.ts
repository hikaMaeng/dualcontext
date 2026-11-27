import type { TokenCounter } from "../types/index.js";

/**
 * `text[from..]` 에서 토큰 수가 `maxTokens` 이하인 가장 긴 앞부분의 끝 위치(배타)를 돌려준다.
 * 토크나이저에 인코딩 위치가 없으므로 문자 위치를 이분 탐색하며 센다. 서로게이트 쌍 가운데서 끊지 않는다.
 * 한 글자도 들어가지 않으면(한 글자가 maxTokens 보다 크면) 최소 한 글자(코드 포인트)를 담는다.
 */
export function fitPrefix(text: string, from: number, maxTokens: number, counter: TokenCounter): number {
  throw new Error("not implemented: chunking/fit");
}