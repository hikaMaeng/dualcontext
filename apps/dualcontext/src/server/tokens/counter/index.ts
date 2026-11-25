import { loadCounter, type TokenCounter } from "tokenizer";
import { tokenizerAsset } from "../location/index.js";

/** 프로세스에 하나뿐인 카운터. 처음 부를 때 만든다(수백 ms). 서버는 시작할 때 미리 불러 둔다. */
let counter: TokenCounter | undefined;

export function tokenCounter(): TokenCounter {
  return (counter ??= loadCounter(tokenizerAsset()));
}

export const countTokens = (text: string): number => tokenCounter().count(text);
