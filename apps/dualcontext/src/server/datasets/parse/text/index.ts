// 텍스트(.txt) 파서(담당 C): 파일 하나 = 문서 하나. 부분 크기(textPartChars)를 넘는 파일은 빈 줄에서 나눠 문서 여러 개로 낸다.
// 제목은 없다(매핑이 파일 경로를 제목으로 쓴다).
import type { Parser } from "../index.js";
import { decodeText } from "../stream/index.js";
import { textParts } from "./parts.js";

export const parseText: Parser = async function* (file, signal, options) {
  const startIndex = options?.startIndex ?? 0;
  let index = 0;
  for await (const text of textParts(decodeText(file.stream(signal)), false)) {
    if (index >= startIndex) yield { kind: "document", index, text, title: null, markdown: false };
    index += 1;
  }
};
