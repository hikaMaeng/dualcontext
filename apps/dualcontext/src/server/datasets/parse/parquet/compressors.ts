// Parquet 압축 해제 상한: hyparquet 은 페이지 머리의 uncompressed_page_size 만큼 출력 버퍼를 만들고 푼다(hyparquet datapage.js decompressPage).
// 그 값은 파일이 정하므로 작은 파일이 큰 메모리를 요구할 수 있다.
// 근거(재현 r5, 2026-11-27): GZIP · 페이지 하나에 몰아넣은 1.2MB 파일(비압축 256MB)이 parseParquet 에서 maxRSS 776MB.
// 규칙: 페이지 하나의 출력 ≤ maxPageBytes, parquetReadObjects 한 번(행 구간 한 덩어리)의 출력 합 ≤ maxBatchBytes.
// ZSTD 는 hyparquet-compressors 가 출력 길이를 무시하고 프레임이 말하는 만큼 만들므로 선언 길이의 버퍼에 풀게 바꾼다(넘치면 오류).
// 압축 없는(UNCOMPRESSED) 페이지는 이 경로를 지나지 않는다: 페이지 바이트가 파일에 그대로 있어 파일 크기 상한이 이미 막는다.
import type { Compressors } from "hyparquet";
import { compressors as base, decompressZstd } from "hyparquet-compressors";

export type ParquetLimits = { maxPageBytes: number; maxBatchBytes: number };

/**
 * 출발값. 일반 작성기(pyarrow · Spark)의 데이터 페이지는 1MB 근처라 64MB 는 넉넉하다. 한 덩어리 목표(batchBytes 128MB)의 4배까지 허용한다
 * (행 구간을 나눠도 hyparquet 이 열 덩어리를 처음부터 다시 풀기 때문이다).
 */
export const parquetLimits: ParquetLimits = { maxPageBytes: 64 * 1024 * 1024, maxBatchBytes: 512 * 1024 * 1024 };

export class ParquetLimitExceeded extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParquetLimitExceeded";
  }
}

const zstd = (input: Uint8Array, outputLength: number) => decompressZstd(input, new Uint8Array(outputLength));

/** parquetReadObjects 한 번에 쓸 압축기 묶음. 상태 = 이 묶음이 지금까지 푼 바이트(호출 하나 동안만 산다). */
export function limitedCompressors(limits: ParquetLimits = parquetLimits): Compressors {
  let used = 0;
  const out: Compressors = {};
  const inner: Compressors = { ...base, ZSTD: zstd };
  for (const [codec, decompress] of Object.entries(inner)) {
    if (!decompress) continue;
    out[codec as keyof Compressors] = (input: Uint8Array, outputLength: number) => {
      if (!Number.isSafeInteger(outputLength) || outputLength < 0 || outputLength > limits.maxPageBytes) {
        throw new ParquetLimitExceeded(`parquet page declares ${outputLength} uncompressed bytes (limit ${limits.maxPageBytes})`);
      }
      used += outputLength;
      if (used > limits.maxBatchBytes) throw new ParquetLimitExceeded(`parquet row range expands to more than ${limits.maxBatchBytes} bytes`);
      const page = decompress(input, outputLength);
      if (page.length > outputLength) throw new ParquetLimitExceeded(`parquet page expanded past its declared ${outputLength} bytes`);
      return page;
    };
  }
  return out;
}
