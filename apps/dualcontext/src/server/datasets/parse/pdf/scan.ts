// PDF 압축 폭탄 검사: unpdf(pdf.js)에 넘기기 전에 파일 안의 스트림(`stream` … `endstream`)을 FlateDecode 로 실제로 풀어 보고 바이트 합에 상한을 건다.
// 근거(재현 r6, 2026-11-27): 196KB PDF 의 내용 스트림 64MB 가 parsePdf 에서 12.0초 · maxRSS 914MB(16MB 는 3.3초 · 364MB). 거의 선형이라 파일이 몇 MB 면 분 단위 · GB 단위가 된다.
// 스트림 사전(/Filter, /Subtype)은 보지 않는다: 내용 스트림에 /Subtype /Image 를 붙여도 pdf.js 는 쪽 내용으로 읽기 때문이다. deflate 가 아닌 스트림
// (DCT · JPX 그림, 다른 필터)은 풀기에 실패해 센 만큼만 더한다.
// 한계(검사가 보지 못하는 것): 암호화된 PDF(스트림이 암호문이라 풀기에 실패한다), FlateDecode 앞에 다른 필터를 겹친 스트림(ASCII85 · ASCIIHex),
// LZWDecode. 이런 파일은 이 검사를 그대로 지나간다(constraints 문서에 적었다).
import { meterInflate } from "../inflate/index.js";

/** 모든 스트림의 실제 해제 바이트 합 상한(출발값). 글 위주 문서의 내용 · 글꼴 스트림은 보통 수십 MB 아래다. Flate 그림이 많은 문서는 걸릴 수 있다. */
export const pdfFlateMaxBytes = 128 * 1024 * 1024;

export class PdfRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfRejected";
  }
}

const keyword = Buffer.from("stream");
const endKeyword = Buffer.from("endstream");

/** 스트림 본문 구간들(`stream` 줄바꿈 다음 ~ `endstream` 앞). */
export function streamRanges(bytes: Uint8Array): { start: number; end: number }[] {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ranges: { start: number; end: number }[] = [];
  let at = buffer.indexOf(keyword, 0);
  while (at !== -1) {
    // `endstream` 의 뒷부분은 건너뛴다.
    const isEnd = at >= 3 && buffer[at - 3] === 0x65 && buffer[at - 2] === 0x6e && buffer[at - 1] === 0x64;
    let start = at + keyword.length;
    if (!isEnd && (buffer[start] === 0x0d || buffer[start] === 0x0a)) {
      if (buffer[start] === 0x0d && buffer[start + 1] === 0x0a) start += 2;
      else start += 1;
      const end = buffer.indexOf(endKeyword, start);
      if (end === -1) {
        ranges.push({ start, end: buffer.length });
        break;
      }
      ranges.push({ start, end });
      at = buffer.indexOf(keyword, end + endKeyword.length);
      continue;
    }
    at = buffer.indexOf(keyword, start);
  }
  return ranges;
}

/** 스트림을 차례로 풀어 합이 상한을 넘으면 PdfRejected. 센 결과를 돌려준다. */
export async function checkPdfStreams(bytes: Uint8Array, maxBytes: number = pdfFlateMaxBytes): Promise<{ streams: number; bytes: number }> {
  let total = 0;
  const ranges = streamRanges(bytes);
  for (const range of ranges) {
    const metered = await meterInflate(bytes.subarray(range.start, range.end), { raw: false, limit: maxBytes - total });
    total += metered.bytes;
    if (total > maxBytes) throw new PdfRejected(`pdf streams expand to more than ${maxBytes} bytes`);
  }
  return { streams: ranges.length, bytes: total };
}
