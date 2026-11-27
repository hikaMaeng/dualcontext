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

/** 글 조각을 줄로 나눈다(\n · \r\n). 마지막 줄은 줄바꿈이 없어도 내놓는다. 빈 줄도 내놓는다. */
export async function* splitLines(chunks: AsyncIterable<string>, maxChars: number = maxLineChars): AsyncGenerator<string> {
  let pending = "";
  for await (const chunk of chunks) {
    pending += chunk;
    let start = 0;
    let newline = pending.indexOf("\n", start);
    while (newline !== -1) {
      const end = newline > start && pending.charCodeAt(newline - 1) === 13 ? newline - 1 : newline;
      yield pending.slice(start, end);
      start = newline + 1;
      newline = pending.indexOf("\n", start);
    }
    pending = pending.slice(start);
    if (pending.length > maxChars) throw new Error(`line longer than ${maxChars} characters`);
  }
  if (pending !== "") yield pending.endsWith("\r") ? pending.slice(0, -1) : pending;
}

/** 파일 이름이 .gz 로 끝나면 stream 을 gzip 해제한 SourceFile 로 바꾼다(slice 는 쓰지 못한다: 순차 형식만 .gz 를 허용한다). */
export function gunzipped(file: SourceFile): SourceFile {
  if (!/\.gz$/i.test(file.path)) return file;
  return {
    ...file,
    stream: (signal) => Readable.from(file.stream(signal)).pipe(createGunzip()) as AsyncIterable<Uint8Array>,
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
