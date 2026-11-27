// Parquet 파서(담당 C): hyparquet 으로 끝의 메타데이터를 읽고 행 그룹 단위로 행을 읽는다(SourceFile.slice = 로컬 구간 읽기 또는 HTTP Range).
// 메모리: 한 번에 행 그룹 하나(크면 batchBytes 근처가 되도록 행 구간을 나눈다). startIndex 앞의 행 그룹은 읽지 않는다.
// 압축 해제는 페이지 · 행 구간 단위 상한을 지난다(compressors.ts): 파일이 선언한 페이지 크기를 그대로 믿고 버퍼를 만들지 않는다.
import { parquetMetadataAsync, parquetReadObjects, type AsyncBuffer } from "hyparquet";
import { throwIfAborted } from "../../../collect/abort/index.js";
import type { SourceFile } from "../../types.js";
import type { Parser } from "../index.js";
import { limitedCompressors, parquetLimits, type ParquetLimits } from "./compressors.js";
import { plainValue } from "./values.js";

/** 한 번에 읽을 압축 해제 크기 목표(바이트). 행 그룹이 이보다 크면 행 구간을 나눈다(그만큼 열 덩어리를 다시 푼다). */
const batchBytes = 128 * 1024 * 1024;

function bufferOf(file: SourceFile, signal?: AbortSignal): AsyncBuffer {
  return { byteLength: file.size, slice: (start, end) => file.slice(start, end ?? file.size, signal) };
}

/** 파일의 행 수(메타데이터만 읽는다). */
export async function parquetRowCount(file: SourceFile, signal?: AbortSignal): Promise<number> {
  const metadata = await parquetMetadataAsync(bufferOf(file, signal));
  return Number(metadata.num_rows);
}

/** 상한(compressors.ts)을 받은 Parquet 파서. 시험은 작은 상한으로 만든다. */
export const createParquetParser = (limits: ParquetLimits = parquetLimits): Parser =>
  async function* (file, signal, options) {
  const buffer = bufferOf(file, signal);
  const metadata = await parquetMetadataAsync(buffer);
  const startIndex = options?.startIndex ?? 0;
  let groupStart = 0;
  for (const group of metadata.row_groups) {
    const rows = Number(group.num_rows);
    const groupEnd = groupStart + rows;
    if (groupEnd > startIndex && rows > 0) {
      const bytes = Number(group.total_byte_size);
      const step = bytes > batchBytes ? Math.max(1, Math.floor((rows * batchBytes) / bytes)) : rows;
      for (let start = Math.max(groupStart, startIndex); start < groupEnd; start += step) {
        throwIfAborted(signal);
        const end = Math.min(groupEnd, start + step);
        // 압축기 묶음은 호출마다 새로 만든다(풀린 바이트 합을 행 구간 한 덩어리 단위로 센다).
        const objects = await parquetReadObjects({ file: buffer, metadata, rowStart: start, rowEnd: end, compressors: limitedCompressors(limits) });
        for (let k = 0; k < objects.length; k += 1) {
          yield { kind: "row", index: start + k, values: plainValue(objects[k]) as Record<string, unknown> };
        }
      }
    }
    groupStart = groupEnd;
  }
};

export const parseParquet: Parser = createParquetParser();
