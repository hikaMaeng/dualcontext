// DOCX(zip) 압축 폭탄 검사: mammoth 에 넘기기 전에 중앙 디렉터리를 읽고, 선언값을 믿지 않고 항목마다 실제로 풀어 본 바이트를 센다.
// 근거(재현 r4, 2026-11-27): document.xml 20MB 를 72KB 로 압축한 DOCX 하나가 mammoth 에서 maxRSS 2,009MB 를 썼다(XML 1MB ≈ RSS 100MB).
// 규칙: 항목 수 · 선언 비압축 합 · 실제 해제 합(전체) · XML 로 보이는 항목의 실제 해제 합에 상한. zip64 · 저장/deflate 외 압축은 거부.
// "XML 로 보이는 항목" = 풀린 첫 바이트가 (BOM · 공백 뒤) `<` 인 것. 이름이 아니라 내용으로 고른다: 관계(.rels)가 가리키는 본문 이름은 아무것이나 될 수 있다.
// 그림 · 글꼴 · 내장 개체처럼 XML 이 아닌 항목은 mammoth 가 XML 로 읽지 않으므로(읽으려 하면 첫 바이트에서 실패) 전체 상한만 받는다.
import { inflateRawSync } from "node:zlib";
import { meterInflate } from "../inflate/index.js";

export type ZipLimits = {
  /** 항목 수 상한. */
  maxEntries: number;
  /** 모든 항목의 실제 해제 바이트 합 상한(선언 합도 같은 값으로 먼저 거른다). */
  maxTotalBytes: number;
  /** XML 로 보이는 항목의 실제 해제 바이트 합 상한(mammoth 메모리가 이 값에 비례한다). */
  maxXmlBytes: number;
};

/** 출발값(측정 근거: 위 머리말). XML 8MB ≈ mammoth RSS 0.8GB, 컨테이너 메모리 상한 4GB(PostgreSQL · 크롤러와 나눠 쓴다). */
export const docxZipLimits: ZipLimits = { maxEntries: 10_000, maxTotalBytes: 512 * 1024 * 1024, maxXmlBytes: 8 * 1024 * 1024 };

export class ZipRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipRejected";
  }
}

const u16 = (view: DataView, at: number) => view.getUint16(at, true);
const u32 = (view: DataView, at: number) => view.getUint32(at, true);

type Entry = { name: string; method: number; compressedSize: number; declaredSize: number; localOffset: number };

/** 끝의 EOCD(0x06054b50)를 찾아 중앙 디렉터리 항목을 읽는다. */
export function centralDirectory(bytes: Uint8Array, limits: ZipLimits = docxZipLimits): Entry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lowest = Math.max(0, bytes.byteLength - 22 - 0xffff);
  let eocd = -1;
  for (let at = bytes.byteLength - 22; at >= lowest; at -= 1) {
    if (u32(view, at) === 0x06054b50) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new ZipRejected("not a zip file (no end of central directory)");
  const count = u16(view, eocd + 10);
  const size = u32(view, eocd + 12);
  const offset = u32(view, eocd + 16);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) throw new ZipRejected("zip64 archives are not supported");
  if (count > limits.maxEntries) throw new ZipRejected(`zip has ${count} entries (limit ${limits.maxEntries})`);
  if (offset + size > eocd) throw new ZipRejected("central directory is out of range");
  const entries: Entry[] = [];
  let at = offset;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > eocd || u32(view, at) !== 0x02014b50) throw new ZipRejected("broken central directory");
    const method = u16(view, at + 10);
    const compressedSize = u32(view, at + 20);
    const declaredSize = u32(view, at + 24);
    const nameLength = u16(view, at + 28);
    const extraLength = u16(view, at + 30);
    const commentLength = u16(view, at + 32);
    const localOffset = u32(view, at + 42);
    if (compressedSize === 0xffffffff || declaredSize === 0xffffffff || localOffset === 0xffffffff) throw new ZipRejected("zip64 entries are not supported");
    const name = Buffer.from(bytes.buffer, bytes.byteOffset + at + 46, Math.min(nameLength, Math.max(0, eocd - at - 46))).toString("utf8");
    entries.push({ name, method, compressedSize, declaredSize, localOffset });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** 풀린 앞부분이 XML 처럼 보이는가(UTF-8/16 BOM · 공백 뒤 `<`). */
export function looksLikeXml(head: Uint8Array): boolean {
  let at = 0;
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) at = 3;
  else if ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)) return true;
  while (at < head.length && (head[at] === 0x20 || head[at] === 0x09 || head[at] === 0x0a || head[at] === 0x0d)) at += 1;
  return at < head.length ? head[at] === 0x3c : head.length === 0;
}

/**
 * 항목 하나를 실제로 풀며 센다(풀린 바이트는 쌓지 않는다). 첫 조각으로 XML 여부를 정하고, 그에 맞는 남은 상한(totalLimit, XML 이면 xmlLimit 도)을
 * 넘는 순간 멈춘다(폭탄을 끝까지 풀지 않는다).
 */
async function inflatedSize(data: Uint8Array, method: number, totalLimit: number, xmlLimit: number): Promise<{ bytes: number; xml: boolean }> {
  if (method === 0) return { bytes: data.byteLength, xml: looksLikeXml(data.subarray(0, 64)) };
  if (method !== 8) throw new ZipRejected(`unsupported zip compression method ${method}`);
  // 깨진 deflate 는 mammoth 도 읽지 못한다(형식 오류는 mammoth 가 낸다): 센 만큼만 쓴다.
  const metered = await meterInflate(data, { raw: true, limit: (head) => (looksLikeXml(head) ? Math.min(totalLimit, xmlLimit) : totalLimit) });
  return { bytes: metered.bytes, xml: metered.head.length > 0 && looksLikeXml(metered.head) };
}

/**
 * 이름이 name 인 항목을 풀어 돌려준다(없으면 null). checkZip 을 통과한 파일에만 쓴다. maxBytes 를 넘게 풀리면 ZipRejected(작은 메타데이터 읽기용).
 */
export async function readEntry(bytes: Uint8Array, name: string, maxBytes: number): Promise<Uint8Array | null> {
  const entry = centralDirectory(bytes).find((item) => item.name === name);
  if (!entry) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const local = entry.localOffset;
  if (local + 30 > bytes.byteLength || u32(view, local) !== 0x04034b50) throw new ZipRejected(`broken local header: ${entry.name}`);
  const start = local + 30 + u16(view, local + 26) + u16(view, local + 28);
  if (start + entry.compressedSize > bytes.byteLength) throw new ZipRejected(`entry data out of range: ${entry.name}`);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) {
    if (data.byteLength > maxBytes) throw new ZipRejected(`${name} is larger than ${maxBytes} bytes`);
    return data;
  }
  if (entry.method !== 8) throw new ZipRejected(`unsupported zip compression method ${entry.method}`);
  try {
    return new Uint8Array(inflateRawSync(data, { maxOutputLength: maxBytes }));
  } catch (error) {
    throw new ZipRejected(`${name} could not be read (${error instanceof Error ? error.message : String(error)})`);
  }
}

/** 검사를 통과하면 아무것도 돌려주지 않고, 상한을 넘거나 구조가 이상하면 ZipRejected. */
export async function checkZip(bytes: Uint8Array, limits: ZipLimits = docxZipLimits): Promise<{ entries: number; totalBytes: number; xmlBytes: number }> {
  const entries = centralDirectory(bytes, limits);
  const declared = entries.reduce((sum, entry) => sum + entry.declaredSize, 0);
  if (declared > limits.maxTotalBytes) throw new ZipRejected(`zip declares ${declared} uncompressed bytes (limit ${limits.maxTotalBytes})`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let total = 0;
  let xml = 0;
  for (const entry of entries) {
    const local = entry.localOffset;
    if (local + 30 > bytes.byteLength || u32(view, local) !== 0x04034b50) throw new ZipRejected(`broken local header: ${entry.name}`);
    const start = local + 30 + u16(view, local + 26) + u16(view, local + 28);
    if (start + entry.compressedSize > bytes.byteLength) throw new ZipRejected(`entry data out of range: ${entry.name}`);
    const data = bytes.subarray(start, start + entry.compressedSize);
    const { bytes: size, xml: isXml } = await inflatedSize(data, entry.method, limits.maxTotalBytes - total, limits.maxXmlBytes - xml);
    total += size;
    if (total > limits.maxTotalBytes) throw new ZipRejected(`zip expands to more than ${limits.maxTotalBytes} bytes`);
    if (isXml) {
      xml += size;
      if (xml > limits.maxXmlBytes) throw new ZipRejected(`document XML expands to more than ${limits.maxXmlBytes} bytes`);
    }
  }
  return { entries: entries.length, totalBytes: total, xmlBytes: xml };
}
