// JSONL(NDJSON) 파서(담당 C): 한 줄 = JSON 값 하나. 빈 줄은 건너뛰고 index 는 빈 줄을 뺀 순번이다.
// 객체는 그대로 열이 되고, 배열 · 원시 값은 { value } 한 열이 된다. 깨진 줄이 있으면 그 줄 번호와 함께 형식 오류.
import type { Parser } from "../index.js";
import { decodeText, splitLines } from "../stream/index.js";

/** JSON 값 하나를 행의 열로 바꾼다(JSON · JSONL 공통). */
export function rowValues(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : { value };
}

export const parseJsonl: Parser = async function* (file, signal, options) {
  const startIndex = options?.startIndex ?? 0;
  let index = 0;
  let line = 0;
  for await (const text of splitLines(decodeText(file.stream(signal)))) {
    line += 1;
    if (text.trim() === "") continue;
    if (index >= startIndex) {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch (error) {
        throw new Error(`line ${line}: ${error instanceof Error ? error.message : String(error)}`);
      }
      yield { kind: "row", index, values: rowValues(value) };
    }
    index += 1;
  }
};
