// 파서들이 함께 쓰는 스트림 도구: 바이트 → UTF-8 글 조각 → 줄, 압축(.gz) 풀기, 통째 읽기(PDF · DOCX 전용).
// 모두 조각 단위로 흘려보내며 파일 전체를 쌓지 않는다(readBytes 만 예외: 상한을 받아 넘으면 오류).
import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import type { SourceFile } from "../../types.js";

/** 통째로 읽는 형식(PDF · DOCX)의 절대 상한(바이트). 데이터셋 파일 상한(출발값 100MB)이 먼저 걸리고, 이것은 그 설정을 크게 올려도 지키는 바닥이다. */
export const wholeFileMaxBytes = 256 * 1024 * 1024;

/** 줄 하나의 상한(글자). 넘으면 오류: 줄바꿈 없는 거대한 파일을 한 줄로 쌓지 않는다. */
export const maxLineChars = 64 * 1024 * 1024;

/** UTF-8 로 풀어 글 조각을 내놓는다. 앞의 BOM 은 버린다(TextDecoder 기본). 잘못된 바이트는 U+FFFD. */
export async function* decodeText(stream: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder("utf-8");
  for await (const chunk of stream) {
    const text = decoder.decode(chunk, { stream: true });
    if (text !== "") yield text;
  }
  const tail = decoder.decode();
  if (tail !== "") yield tail;
}

/**
 * 글 조각을 줄로 나눈다(\n · \r\n). 마지막 줄은 줄바꿈이 없어도 내놓는다. 빈 줄도 내놓는다.
 * 줄바꿈은 새 조각 안에서만 찾고, 아직 끝나지 않은 줄은 조각 배열로 모았다가 줄이 끝날 때 한 번 잇는다: 긴 줄이 조각마다
 * 앞에서부터 다시 훑이거나 다시 복사되지 않는다(예전 구현은 `pending += chunk` 뒤 처음부터 indexOf 해서 줄 길이의 제곱 비용이었다).
 */
export async function* splitLines(chunks: AsyncIterable<string>, maxChars: number = maxLineChars): AsyncGenerator<string> {
  let parts: string[] = [];
  let partsLength = 0;
  const finish = (last: string): string => {
    let line = parts.length === 0 ? last : parts.join("") + last;
    parts = [];
    partsLength = 0;
    if (line.endsWith("\r")) line = line.slice(0, -1);
    return line;
  };
  for await (const chunk of chunks) {
    let start = 0;
    let newline = chunk.indexOf("\n");
    while (newline !== -1) {
      yield finish(chunk.slice(start, newline));
      start = newline + 1;
      newline = chunk.indexOf("\n", start);
    }
    if (start < chunk.length) {
      parts.push(start === 0 ? chunk : chunk.slice(start));
      partsLength += chunk.length - start;
      if (partsLength > maxChars) throw new Error(`line longer than ${maxChars} characters`);
    }
  }
  if (partsLength > 0) yield finish("");
}

/**
 * gzip 해제 바이트 상한: 압축본의 100배, 64MB 이상 2GB 이하. 근거(재현 r7, 2026-11-27): 1MB `.jsonl.gz`(비압축 512MB, 짧은 레코드)가 55.3초 동안
 * 레코드 5,368만 개를 냈고, 0.5MB 빈 줄 파일은 120.8초를 돌았다(메모리는 줄 상한으로 이미 묶여 있다 — 문제는 시간).
 * 보통 글 · JSON 의 gzip 비율은 10배 안팎이라 100배는 넉넉하다.
 */
export const gunzipRatio = 100;
export const gunzipMinBytes = 64 * 1024 * 1024;
export const gunzipMaxBytes = 2 * 1024 * 1024 * 1024;
/** 압축본 크기를 모르면(0 이하) 절대 상한만 건다. */
export const gunzipLimit = (compressedBytes: number): number =>
  compressedBytes > 0 ? Math.min(gunzipMaxBytes, Math.max(gunzipMinBytes, compressedBytes * gunzipRatio)) : gunzipMaxBytes;

/** 바이트 수를 세며 흘려보내고 상한을 넘으면 오류(형식 오류 = ParseError 로 바뀐다). */
async function* capped(stream: AsyncIterable<Uint8Array>, limit: number): AsyncGenerator<Uint8Array> {
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.byteLength;
    if (total > limit) throw new Error(`gzip expands to more than ${limit} bytes`);
    yield chunk;
  }
}

/** 파일 이름이 .gz 로 끝나면 stream 을 gzip 해제한 SourceFile 로 바꾼다(slice 는 쓰지 못한다: 순차 형식만 .gz 를 허용한다). 해제 바이트는 gunzipLimit 까지. */
export function gunzipped(file: SourceFile, limit: number = gunzipLimit(file.size)): SourceFile {
  if (!/\.gz$/i.test(file.path)) return file;
  return {
    ...file,
    stream: (signal) => capped(Readable.from(file.stream(signal)).pipe(createGunzip()) as AsyncIterable<Uint8Array>, limit),
    slice: () => Promise.reject(new Error("compressed files are read sequentially"))
  };
}

/**
 * 파일 전체를 바이트로 읽는다. 문서 전체 구조가 필요한 PDF · DOCX 전용이며 파일 크기 상한 안에서만 부른다.
 * maxBytes 를 넘으면 오류(파일 크기 기록이 실제와 달라도 상한을 지킨다).
 */
export async function readBytes(file: SourceFile, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of file.stream(signal)) {
    total += chunk.byteLength;
    if (total > maxBytes) throw new Error(`file larger than ${maxBytes} bytes`);
    parts.push(chunk);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}
