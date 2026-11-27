// 디스크 파일 → SourceFile(업로드 · 폴더 출처 공용). 순차 읽기는 createReadStream(256KB 조각), 구간 읽기는 파일 핸들의 read.
// check 를 주면 열 때마다 먼저 부른다(폴더 출처: 목록을 만든 뒤 심볼릭 링크가 바뀌었는지 실제 경로를 다시 검사한다).
import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { throwIfAborted } from "../../../collect/abort/index.js";
import { formatOf } from "../../parse/index.js";
import type { SourceFile } from "../../types.js";

const chunkBytes = 256 * 1024;

export function localFile(absolute: string, relative: string, size: number, check?: () => Promise<void>): SourceFile {
  return {
    path: relative,
    size,
    format: formatOf(relative),
    stream: async function* (signal) {
      throwIfAborted(signal);
      await check?.();
      const stream = createReadStream(absolute, { highWaterMark: chunkBytes, ...(signal ? { signal } : {}) });
      try {
        for await (const chunk of stream) yield chunk as Buffer;
      } finally {
        stream.destroy();
      }
    },
    slice: async (start, end, signal) => {
      throwIfAborted(signal);
      await check?.();
      const length = Math.max(0, Math.min(end, size) - start);
      const handle = await open(absolute, "r");
      try {
        const buffer = Buffer.alloc(length);
        let read = 0;
        while (read < length) {
          const { bytesRead } = await handle.read(buffer, read, length - read, start + read);
          if (bytesRead === 0) break;
          read += bytesRead;
        }
        return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + read) as ArrayBuffer;
      } finally {
        await handle.close();
      }
    }
  };
}
