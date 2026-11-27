import type { TokenCounter } from "../../types/index.js";

/**
 * 허깅페이스 `tokenizer.json`(+ 선택 `tokenizer_config.json`) 으로 카운터를 만든다. BPE · WordPiece · Unigram 을 `@huggingface/tokenizers` 로 센다.
 * 특수 토큰은 더하지 않는다(add_special_tokens: false). 파일을 받는 일은 호출자(서버의 huggingface 클라이언트) 몫이다.
 */
export function createHfCounter(name: string, tokenizerJson: unknown, tokenizerConfig?: unknown): TokenCounter {
  throw new Error("not implemented: chunking/tokenizers/huggingface");
}