import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { ParseError } from "../index.js";
import { docxFile, records, tempFiles } from "../testing/index.js";
import { checkZip, docxZipLimits, looksLikeXml, ZipRejected } from "./zip.js";

type Item = { name: string; data: Buffer; method?: 0 | 8; declared?: number };

/** deflate(기본) 또는 저장 방식 zip. declared 로 중앙 디렉터리의 비압축 크기를 거짓으로 적을 수 있다. */
function zip(items: Item[], options: { eocdCount?: number } = {}): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const item of items) {
    const method = item.method ?? 8;
    const name = Buffer.from(item.name, "utf8");
    const body = method === 8 ? deflateRawSync(item.data, { level: 9 }) : item.data;
    const declared = item.declared ?? item.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(item.data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(item.data), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(declared, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(options.eocdCount ?? items.length, 8);
  end.writeUInt16LE(options.eocdCount ?? items.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

const xml = (bytes: number) => Buffer.from(`<?xml version="1.0"?><w:document><w:body>${"<w:p><w:r><w:t>aaaaaaaaaaaaaaaa</w:t></w:r></w:p>".repeat(Math.ceil(bytes / 48))}</w:body></w:document>`);
const png = (bytes: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(bytes)]);

test("DOCX zip 검사: 정상 DOCX(저장 방식)는 통과하고 XML 바이트를 센다", async () => {
  const result = await checkZip(docxFile([{ text: "본문" }]));
  assert.equal(result.entries, 5);
  assert.ok(result.xmlBytes > 0 && result.xmlBytes === result.totalBytes);
});

test("DOCX zip 검사: XML 이 상한(8MB)을 넘게 풀리는 압축 폭탄은 거부(재현 r4 의 모양, 파서는 ParseError)", async () => {
  const bomb = zip([{ name: "word/document.xml", data: xml(docxZipLimits.maxXmlBytes + 1024) }]);
  assert.ok(bomb.byteLength < 200_000, `압축본은 작다(${bomb.byteLength}B)`);
  await assert.rejects(checkZip(bomb), (error: unknown) => error instanceof ZipRejected && /document XML expands/.test(error.message));
  const files = await tempFiles();
  try {
    await assert.rejects(records(await files.write("bomb.docx", bomb)), (error: unknown) => error instanceof ParseError && /document XML expands/.test(error.message));
  } finally {
    await files.done();
  }
});

test("DOCX zip 검사: 선언 크기를 작게 속여도 실제로 풀어 센다, 선언 합이 크면 풀기 전에 거부", async () => {
  const limits = { maxEntries: 10, maxTotalBytes: 1_000_000, maxXmlBytes: 100_000 };
  await assert.rejects(checkZip(zip([{ name: "word/document.xml", data: xml(200_000), declared: 10 }]), limits), /document XML expands/);
  await assert.rejects(checkZip(zip([{ name: "a.bin", data: png(10), declared: 2_000_000 }]), limits), /declares/);
  await assert.rejects(checkZip(zip([{ name: "a.png", data: png(1_200_000), declared: 10 }]), limits), /expands to more than/);
});

test("DOCX zip 검사: 그림(XML 아님)은 전체 상한만, 이름이 그림이어도 내용이 XML 이면 XML 로 센다", async () => {
  const limits = { maxEntries: 10, maxTotalBytes: 10_000_000, maxXmlBytes: 100_000 };
  assert.equal((await checkZip(zip([{ name: "word/media/a.png", data: png(2_000_000) }]), limits)).xmlBytes, 0);
  await assert.rejects(checkZip(zip([{ name: "word/media/a.png", data: xml(200_000) }]), limits), /document XML expands/);
});

test("DOCX zip 검사: 항목 수 · zip64 · 지원하지 않는 압축 방식 · zip 아님은 거부", async () => {
  await assert.rejects(checkZip(zip([{ name: "a.xml", data: xml(10) }]), { maxEntries: 0, maxTotalBytes: 1e9, maxXmlBytes: 1e9 }), /entries/);
  await assert.rejects(checkZip(zip([{ name: "a.xml", data: xml(10) }], { eocdCount: 0xffff })), /zip64/);
  const bzip = zip([{ name: "a.xml", data: xml(10), method: 0 }]);
  Buffer.from(bzip.buffer).writeUInt16LE(12, bzip.byteLength - 22 - 46 - "a.xml".length + 10);
  await assert.rejects(checkZip(bzip), /compression method 12/);
  await assert.rejects(checkZip(new Uint8Array(Buffer.from("plain text"))), /not a zip/);
});

test("XML 판별: BOM · 공백 뒤 < 는 XML, 그림 머리는 아님", () => {
  assert.equal(looksLikeXml(Buffer.from("﻿  <?xml")), true);
  assert.equal(looksLikeXml(Buffer.from([0xff, 0xfe, 0x3c, 0])), true);
  assert.equal(looksLikeXml(png(4)), false);
});
