// 응답 본문 크기 상한(허깅페이스 JSON 응답 공용). Content-Length 가 상한을 넘으면 읽기 전에, 없거나 거짓이면 실제로 읽은 바이트가 넘는 순간 끊는다.
// 상한을 넘은 응답은 HfError(upstream, "response too large"): 받은 만큼도 쓰지 않는다.
import { HfError } from "../errors/index.js";

/** API 응답(JSON) 기본 상한. tree 1,000 항목 · rows 100 행 · 검색 50 개는 보통 수 MB 아래다. */
export const jsonMaxBytes = 32 * 1024 * 1024;
/** 모델 파일 JSON(tokenizer.json 등) 상한. 큰 다국어 토크나이저도 수십 MB 아래다. */
export const modelJsonMaxBytes = 64 * 1024 * 1024;
/** 오류 응답에서 메시지로 읽는 상한. */
export const errorBodyMaxBytes = 64 * 1024;

/** 본문을 상한까지 읽어 바이트로 돌려준다. truncate 면 상한에서 자르고(오류 메시지용), 아니면 넘을 때 HfError. */
export async function readCapped(response: Response, maxBytes: number, options: { truncate?: boolean } = {}): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (!options.truncate && Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new HfError("upstream", `response too large (${declared} bytes, limit ${maxBytes})`, response.status);
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.byteLength > maxBytes) {
        if (options.truncate) {
          parts.push(value.subarray(0, maxBytes - total));
          total = maxBytes;
          break;
        }
        throw new HfError("upstream", `response too large (more than ${maxBytes} bytes)`, response.status);
      }
      parts.push(value);
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

/** 상한 안에서 읽어 JSON 으로 푼다. 문법 오류는 SyntaxError 그대로(호출자가 분류한다). */
export async function readJsonCapped<T>(response: Response, maxBytes: number): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await readCapped(response, maxBytes))) as T;
}
