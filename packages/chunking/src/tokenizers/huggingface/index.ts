import { Tokenizer } from "@huggingface/tokenizers";
import type { TokenCounter } from "../../types/index.js";

/**
 * 허깅페이스 `tokenizer.json`(+ 선택 `tokenizer_config.json`) 으로 카운터를 만든다. BPE · WordPiece · Unigram 을 `@huggingface/tokenizers` 로 센다.
 * 특수 토큰은 더하지 않는다(add_special_tokens: false). 파일을 받는 일은 호출자(서버의 huggingface 클라이언트) 몫이다.
 * 모양이 틀린 JSON(model 이 없음)은 여기서 던진다: 빌드가 시작 전에 실패하게.
 */
export function createHfCounter(name: string, tokenizerJson: unknown, tokenizerConfig?: unknown): TokenCounter {
  if (typeof tokenizerJson !== "object" || tokenizerJson === null || typeof (tokenizerJson as { model?: unknown }).model !== "object") {
    throw new Error(`tokenizer.json for ${name} has no model section`);
  }
  const config = typeof tokenizerConfig === "object" && tokenizerConfig !== null ? tokenizerConfig : {};
  const tokenizer = new Tokenizer(tokenizerJson, config);
  return {
    name,
    count: (text) => (text === "" ? 0 : tokenizer.encode(text, { add_special_tokens: false }).ids.length)
  };
}
