import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { parquetWriteBuffer } from "hyparquet-writer";
import type { DatasetSource } from "dualcontext_domain/common";
import { docxFile, pdfFile } from "../../parse/testing/index.js";
import { SourceError } from "../errors/index.js";
import { resolveRevision } from "../revision/index.js";
import { mockHf, readAll, tempVolume } from "../testing/index.js";
import { saveUpload, uploadsRoot } from "../upload/index.js";
import { countDocuments, resumePoint } from "./index.js";

const mapping = { title: "{title}", body: "{body}", embedText: "", sourceId: "{id}" };

function parquet(prefix: string, rows: number): Uint8Array {
  return new Uint8Array(
    parquetWriteBuffer({
      columnData: [
        { name: "id", data: Array.from({ length: rows }, (_, i) => `${prefix}-${i}`), type: "STRING" },
        { name: "title", data: Array.from({ length: rows }, (_, i) => `${prefix} 제목 ${i}`), type: "STRING" },
        { name: "body", data: Array.from({ length: rows }, (_, i) => `${prefix} 본문 ${i}`), type: "STRING" }
      ],
      rowGroupSize: 4
    })
  );
}

/** 여러 형식이 섞인 업로드(형식 미지원 · 깨진 파일 포함). 큰 txt 는 부분 3개로 나뉜다. */
async function mixedUpload(ctx: Parameters<typeof saveUpload>[0], dataDir: string) {
  const put = async (name: string, data: string | Uint8Array, uploadId?: string) =>
    saveUpload(ctx, { ...(uploadId ? { uploadId } : {}), name, body: Readable.from([Buffer.from(data)]), maxBytes: 50 * 1024 * 1024 });
  const first = await put("a.csv", "id,title,body\nr1,첫 행,첫 본문\nr2,둘째 행,둘째 본문\nr3,,\n");
  const id = first.uploadId;
  await put("b.md", "# 문서 B\n\n본문 B", id);
  const paragraph = `${"lorem ipsum dolor sit amet ".repeat(40)}\n\n`;
  await put("c.txt", paragraph.repeat(Math.ceil(2_200_000 / paragraph.length)), id);
  await put("d.jsonl", '{"id":"j1","title":"제이","body":"제이 본문"}\n{"id":"j2","title":"제이2","body":"본문2"}\n', id);
  await put("e.parquet", parquet("p", 10), id);
  await put("f.pdf", pdfFile([["PDF body text"]], "PDF Title"), id);
  await put("g.docx", docxFile([{ text: "워드 제목", style: "Heading1" }, { text: "워드 본문" }]), id);
  await put("h.json", "[{broken", id);
  // 확장자를 모르는 파일은 업로드가 받지 않으므로 폴더에 직접 둔다(옛 업로드 · 수동 복사 흉내).
  await writeFile(path.join(uploadsRoot(dataDir), id, "x.bin"), "binary");
  return { kind: "upload", uploadId: id, files: [] } as DatasetSource;
}

test("업로드 출처: 8개 형식을 이름 순 · 레코드 순으로 문서화하고, 형식 미지원 · 형식 오류는 건너뛴다", async () => {
  const v = await tempVolume();
  try {
    const source = await mixedUpload(v.ctx, v.dataDir);
    const { docs, skipped } = await readAll(v.ctx, source, { mapping });
    const ids = docs.map((d) => d.docId);
    assert.deepEqual(ids, [
      "a.csv#0",
      "a.csv#1",
      "b.md",
      "c.txt",
      "c.txt#1",
      "c.txt#2",
      "d.jsonl#0",
      "d.jsonl#1",
      ...Array.from({ length: 10 }, (_, i) => `e.parquet#${i}`),
      "f.pdf",
      "g.docx"
    ]);
    assert.deepEqual(skipped, [
      ["h.json", "parse-error"],
      ["x.bin", "unsupported"]
    ]);
    const byId = new Map(docs.map((d) => [d.docId, d]));
    assert.equal(byId.get("a.csv#0")?.title, "첫 행");
    assert.equal(byId.get("a.csv#0")?.sourceId, "r1");
    assert.equal(byId.get("b.md")?.markdown, true);
    assert.equal(byId.get("e.parquet#3")?.body, "p 본문 3");
    assert.equal(byId.get("f.pdf")?.title, "PDF Title");
    assert.equal(byId.get("g.docx")?.title, "워드 제목");
    assert.equal(
      docs
        .filter((d) => d.docId.startsWith("c.txt"))
        .map((d) => d.body)
        .join("").length >= 2_200_000,
      true
    );
  } finally {
    await v.done();
  }
});

test("재개: 어느 문서 뒤에서 이어도 처음부터 읽은 순서의 나머지와 같다(Parquet · 큰 글 부분 · 행 포함)", async () => {
  const v = await tempVolume();
  try {
    const source = await mixedUpload(v.ctx, v.dataDir);
    const { docs } = await readAll(v.ctx, source, { mapping });
    assert.deepEqual(
      (await readAll(v.ctx, source, { mapping })).docs.map((d) => d.contentHash),
      docs.map((d) => d.contentHash)
    );
    for (let k = 0; k < docs.length; k += 1) {
      const rest = await readAll(v.ctx, source, { mapping, afterDocId: (docs[k] as (typeof docs)[number]).docId });
      assert.deepEqual(
        rest.docs.map((d) => d.docId),
        docs.slice(k + 1).map((d) => d.docId),
        `after ${docs[k]?.docId}`
      );
      assert.deepEqual(
        rest.docs.map((d) => d.contentHash),
        docs.slice(k + 1).map((d) => d.contentHash)
      );
    }
    await assert.rejects(readAll(v.ctx, source, { afterDocId: "nope.csv#1" }), (error: unknown) => error instanceof SourceError && error.code === "source-changed");
  } finally {
    await v.done();
  }
});

test("revision: 파일 해시를 고정하고, 내용 · 크기가 바뀌거나 파일이 없어지면 source-changed 로 멈춘다", async () => {
  const v = await tempVolume();
  try {
    const first = await saveUpload(v.ctx, { name: "a.md", body: Readable.from(["# 원래 내용"]), maxBytes: 1000 });
    await saveUpload(v.ctx, { uploadId: first.uploadId, name: "b.md", body: Readable.from(["# 둘째"]), maxBytes: 1000 });
    await writeFile(path.join(uploadsRoot(v.dataDir), first.uploadId, "z.bin"), "?");
    const source: DatasetSource = { kind: "upload", uploadId: first.uploadId, files: [] };
    const revision = await resolveRevision(v.ctx, source);
    assert.equal(revision.kind, "files");
    assert.ok(revision.kind === "files");
    assert.deepEqual(
      revision.files.map((f) => [f.path, f.size, f.sha256 === "" ? "" : "sha"]),
      [
        ["a.md", Buffer.byteLength("# 원래 내용"), "sha"],
        ["b.md", Buffer.byteLength("# 둘째"), "sha"],
        ["z.bin", 1, ""]
      ]
    );
    assert.equal((await readAll(v.ctx, source, { revision })).docs.length, 2);

    // 같은 크기, 다른 내용.
    await writeFile(path.join(uploadsRoot(v.dataDir), first.uploadId, "a.md"), "# 바뀐 내용");
    await assert.rejects(readAll(v.ctx, source, { revision }), (error: unknown) => error instanceof SourceError && error.status === 409 && /changed/.test(error.message));
    await writeFile(path.join(uploadsRoot(v.dataDir), first.uploadId, "a.md"), "# 크기가 바뀐 내용");
    await assert.rejects(readAll(v.ctx, source, { revision }), (error: unknown) => error instanceof SourceError && /size changed/.test(error.message));
    // 해시를 다시 고정하면 다시 읽힌다.
    const again = await resolveRevision(v.ctx, source);
    assert.equal((await readAll(v.ctx, source, { revision: again })).docs[0]?.body, "# 크기가 바뀐 내용");
  } finally {
    await v.done();
  }
});

test("상한: 파일 크기 상한을 넘는 파일은 too-large 로 건너뛴다", async () => {
  const v = await tempVolume();
  try {
    const first = await saveUpload(v.ctx, { name: "small.txt", body: Readable.from(["짧다"]), maxBytes: 1000 });
    await saveUpload(v.ctx, { uploadId: first.uploadId, name: "large.txt", body: Readable.from(["x".repeat(500)]), maxBytes: 1000 });
    const { docs, skipped } = await readAll(v.ctx, { kind: "upload", uploadId: first.uploadId, files: [] }, { limits: { maxFileBytes: 100 } });
    assert.deepEqual(
      docs.map((d) => d.docId),
      ["small.txt"]
    );
    assert.deepEqual(skipped, [["large.txt", "too-large"]]);
  } finally {
    await v.done();
  }
});

test("폴더 출처: 볼륨 폴더를 읽고 revision · 재개가 같은 규칙으로 동작한다", async () => {
  const v = await tempVolume();
  try {
    await mkdir(path.join(v.dataDir, "workspace", "p", "docs", "sub"), { recursive: true });
    await writeFile(path.join(v.dataDir, "workspace", "p", "docs", "b.md"), "# B");
    await writeFile(path.join(v.dataDir, "workspace", "p", "docs", "sub", "a.md"), "# A");
    const source: DatasetSource = { kind: "folder", path: "workspace/p/docs", include: ["*.md"], exclude: [] };
    const revision = await resolveRevision(v.ctx, source);
    const { docs } = await readAll(v.ctx, source, { revision });
    assert.deepEqual(
      docs.map((d) => [d.docId, d.title]),
      [
        ["b.md", "B"],
        ["sub/a.md", "A"]
      ]
    );
    assert.deepEqual(
      (await readAll(v.ctx, source, { revision, afterDocId: "b.md" })).docs.map((d) => d.docId),
      ["sub/a.md"]
    );
  } finally {
    await v.done();
  }
});

test("HF 출처: 고정한 sha 로 파일을 받고(경로 순) 행 상한을 지키며, 재개 때 앞 파일의 행 수를 메타데이터로 센다", async () => {
  const { hf, calls } = mockHf({
    revision: "sha-main",
    parquet: true,
    files: [
      { path: "default/train/0000.parquet", bytes: parquet("a", 10) },
      { path: "default/train/0001.parquet", bytes: parquet("b", 10) }
    ]
  });
  const v = await tempVolume(hf);
  try {
    const source: DatasetSource = { kind: "huggingface", repo: "owner/name", config: "default", split: "train", maxRows: 15 };
    const revision = await resolveRevision(v.ctx, source);
    assert.deepEqual(revision, { kind: "huggingface", sha: "sha-main", parquet: true, files: ["default/train/0000.parquet", "default/train/0001.parquet"] });
    const { docs } = await readAll(v.ctx, source, { mapping, revision });
    assert.equal(docs.length, 15);
    assert.equal(docs[14]?.docId, "default/train/0001.parquet#4");
    assert.equal(calls.datasetFiles.at(-1), "sha-main");
    const rest = await readAll(v.ctx, source, { mapping, revision, afterDocId: "default/train/0001.parquet#1" });
    assert.deepEqual(
      rest.docs.map((d) => d.docId),
      ["default/train/0001.parquet#2", "default/train/0001.parquet#3", "default/train/0001.parquet#4"]
    );
    await assert.rejects(readAll(v.ctx, source, { revision: { ...revision, files: ["other.parquet"] } }), (error: unknown) => error instanceof SourceError && error.code === "source-changed");
    assert.equal(await countDocuments(v.ctx, source).catch(() => "no-splits"), null);
  } finally {
    await v.done();
  }
});

test("HF 원본 파일(변환본 없음): JSONL 을 stream 으로 읽는다", async () => {
  const { hf, calls } = mockHf({ revision: "s1", parquet: false, files: [{ path: "data/train.jsonl", bytes: new TextEncoder().encode('{"id":"1","title":"t","body":"원본 본문"}\n') }] });
  const v = await tempVolume(hf);
  try {
    const { docs } = await readAll(v.ctx, { kind: "huggingface", repo: "o/n", config: "default", split: "train", maxRows: null }, { mapping });
    assert.deepEqual(
      docs.map((d) => [d.docId, d.body]),
      [["data/train.jsonl#0", "원본 본문"]]
    );
    assert.deepEqual(calls.stream, ["https://hf.test/data/train.jsonl"]);
  } finally {
    await v.done();
  }
});

test("예상 문서 수: 줄 수 · 메타데이터 · 파일 수로 어림하고 JSON 이 섞이면 null, HF 는 분할 행 수(행 상한 적용)", async () => {
  const v = await tempVolume();
  try {
    const first = await saveUpload(v.ctx, { name: "a.csv", body: Readable.from(["h\n1\n2\n3"]), maxBytes: 1000 });
    await saveUpload(v.ctx, { uploadId: first.uploadId, name: "b.jsonl", body: Readable.from(['{"a":1}\n{"a":2}\n']), maxBytes: 1000 });
    await saveUpload(v.ctx, { uploadId: first.uploadId, name: "c.md", body: Readable.from(["# c"]), maxBytes: 1000 });
    await saveUpload(v.ctx, { uploadId: first.uploadId, name: "d.parquet", body: Readable.from([Buffer.from(parquet("d", 7))]), maxBytes: 100_000 });
    const source: DatasetSource = { kind: "upload", uploadId: first.uploadId, files: [] };
    assert.equal(await countDocuments(v.ctx, source), 3 + 2 + 1 + 7);
    await saveUpload(v.ctx, { uploadId: first.uploadId, name: "e.json", body: Readable.from(["[]"]), maxBytes: 1000 });
    assert.equal(await countDocuments(v.ctx, source), null);
  } finally {
    await v.done();
  }
  const { hf } = mockHf({ revision: "s", parquet: true, files: [], splits: { configs: [{ config: "default", splits: [{ split: "train", rows: 1000 }] }] } });
  const h = await tempVolume(hf);
  try {
    assert.equal(await countDocuments(h.ctx, { kind: "huggingface", repo: "o/n", config: "default", split: "train", maxRows: 50 }), 50);
    assert.equal(await countDocuments(h.ctx, { kind: "huggingface", repo: "o/n", config: "default", split: "train", maxRows: null }), 1000);
    assert.equal(await countDocuments(h.ctx, { kind: "huggingface", repo: "o/n", config: "default", split: "test", maxRows: null }), null);
  } finally {
    await h.done();
  }
});

test("resumePoint: 같은 접두를 가진 경로 중 정확한 파일을 고른다", () => {
  assert.deepEqual(resumePoint(["a", "a#1"], "a#1"), { fileIndex: 1, recordIndex: 0 });
  assert.deepEqual(resumePoint(["a", "b"], "a#7"), { fileIndex: 0, recordIndex: 7 });
  assert.throws(() => resumePoint(["a"], "a#x"), SourceError);
});
