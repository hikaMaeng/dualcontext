// JSON 파서(담당 C): 객체 배열(최상위 배열 또는 `{"data": [...]}` 처럼 값이 배열인 첫 속성)을 원소 단위로 스트리밍한다.
// 레코드 배열이 없으면 값 하나가 행 하나다. 원소가 객체가 아니면 { value } 한 열.
import type { Parser } from "../index.js";
import { rowValues } from "../jsonl/index.js";
import { decodeText } from "../stream/index.js";
import { scanJsonRecords } from "./scanner.js";

export const parseJson: Parser = async function* (file, signal, options) {
  const startIndex = options?.startIndex ?? 0;
  let index = 0;
  for await (const value of scanJsonRecords(decodeText(file.stream(signal)))) {
    if (index >= startIndex) yield { kind: "row", index, values: rowValues(value) };
    index += 1;
  }
};
