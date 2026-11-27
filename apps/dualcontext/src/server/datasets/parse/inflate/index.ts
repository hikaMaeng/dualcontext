// 압축 해제 계량(DOCX zip · PDF 스트림 검사 공용): deflate 데이터를 실제로 풀며 바이트만 센다(풀린 내용은 쌓지 않는다).
// 선언값(zip 중앙 디렉터리 · PDF /Length)을 믿지 않기 위한 도구다. 상한을 넘는 순간 멈춰 폭탄을 끝까지 풀지 않는다.
import { Readable } from "node:stream";
import { createInflate, createInflateRaw } from "node:zlib";

export type Metered = {
  /** 센 바이트(상한을 넘으면 넘은 시점까지). */
  bytes: number;
  /** 풀린 앞부분(최대 64바이트, 내용 분류용). */
  head: Uint8Array;
  /** deflate 가 아니거나 깨져 중간에 실패했다. */
  failed: boolean;
};

/**
 * data 를 푼다. raw = zip 항목(헤더 없는 deflate), 아니면 zlib(PDF FlateDecode). limit(head 를 보고 정하는 함수면 첫 조각 뒤 다시 정한다)을 넘으면 멈춘다.
 */
export async function meterInflate(data: Uint8Array, options: { raw: boolean; limit: number | ((head: Uint8Array) => number) }): Promise<Metered> {
  const inflate = options.raw ? createInflateRaw() : createInflate();
  const source = Readable.from([Buffer.from(data.buffer, data.byteOffset, data.byteLength)]);
  let bytes = 0;
  let head: Uint8Array | null = null;
  let limit = typeof options.limit === "number" ? options.limit : Number.POSITIVE_INFINITY;
  let failed = false;
  source.pipe(inflate);
  try {
    for await (const chunk of inflate as AsyncIterable<Buffer>) {
      if (head === null) {
        head = Uint8Array.from(chunk.subarray(0, 64));
        if (typeof options.limit === "function") limit = options.limit(head);
      }
      bytes += chunk.length;
      if (bytes > limit) break;
    }
  } catch {
    failed = true;
  } finally {
    source.unpipe(inflate);
    inflate.destroy();
  }
  return { bytes, head: head ?? new Uint8Array(), failed };
}
