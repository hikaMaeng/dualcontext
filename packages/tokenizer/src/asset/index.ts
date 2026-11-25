import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createCounter, type TokenCounter } from "../counter/index.js";

/** 패키지에 든 기본 자산(Qwen3.5 계열 토크나이저의 병합표). 번들해서 쓰는 쪽은 자산을 복사하고 그 위치를 넘긴다. */
export const defaultAsset = new URL("../../assets/qwen35.merges.gz", import.meta.url);

/** 자산을 읽어 카운터를 만든다. 병합표 구성에 수백 ms 가 걸리므로 프로세스에서 한 번만 부른다. */
export function loadCounter(asset: URL | string = defaultAsset): TokenCounter {
  const [head, ...merges] = gunzipSync(readFileSync(asset)).toString("utf8").split("\n");
  const header = JSON.parse(head) as { name: string; specials: string[] };
  return createCounter({ name: header.name, merges, specials: header.specials });
}
