import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import express from "express";
import request from "supertest";
import type { DatasetPreviewResponse, DatasetUploadResponse } from "dualcontext_domain/common";
import { mockHf, tempVolume } from "../../datasets/sources/testing/index.js";
import { uploadsRoot } from "../../datasets/sources/upload/index.js";
import type { DatasetContext } from "../../datasets/types.js";
import { datasetSourcesRouter } from "./index.js";
import { datasetUploadsRouter } from "./uploads/index.js";

function app(ctx: DatasetContext, options: { maxBytes?: number; reserveBytes?: number } = {}) {
  const server = express();
  // admin/index.ts 와 같은 순서: 원시 업로드 → JSON 파서 → 출처 라우터.
  server.use(datasetUploadsRouter(ctx, { maxBytes: 4096, ...options }));
  server.use(express.json());
  server.use(datasetSourcesRouter(ctx));
  return server;
}

const chunking = { method: "recursive", maxTokens: 64, overlapTokens: 8, minTokens: 0, headingPrefix: true, stripFrontMatter: true, tokenizer: { kind: "builtin" } };

test("PUT /dataset-uploads: application/json 으로 보낸 .json 도 원시 바이트로 저장하고, 같은 uploadId 로 파일을 더한다", async () => {
  const v = await tempVolume();
  try {
    const server = app(v.ctx);
    const first = await request(server).put("/dataset-uploads").query({ name: "../q&a.json" }).set("Content-Type", "application/json").send('[{"question":"휴가는?","answer":"15일"}]');
    assert.equal(first.status, 201);
    const body = first.body as DatasetUploadResponse;
    assert.equal(body.file.name, "q&a.json");
    assert.equal(body.file.originalName, "../q&a.json");
    assert.equal(body.file.format, "json");
    const second = await request(server).put("/dataset-uploads").query({ name: "규정.md", uploadId: body.uploadId }).set("Content-Type", "text/markdown").send("# 휴가 규정\n\n연차는 15일이다.");
    assert.equal(second.status, 201);
    assert.deepEqual((await readdir(path.join(uploadsRoot(v.dataDir), body.uploadId))).sort(), ["q&a.json", "규정.md"]);

    const preview = await request(server)
      .post("/datasets/preview")
      .send({ source: { kind: "upload", uploadId: body.uploadId, files: [] }, chunking, embedding: { documentPrefix: "", inputLimit: null } });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const result = preview.body as DatasetPreviewResponse;
    assert.equal(result.tabular, true);
    assert.deepEqual(result.columns, ["question", "answer"]);
    assert.deepEqual(result.suggestedMapping, { title: "{question}", body: "{question}\n\n{answer}", embedText: "", sourceId: "" });
    assert.deepEqual(
      result.documents.map((d) => [d.docId, d.title]),
      [
        ["q&a.json#0", "휴가는?"],
        ["규정.md", "휴가 규정"]
      ]
    );
    assert.equal(result.totalFiles, 2);
    assert.ok(result.chunks.length >= 2);
    assert.ok(result.chunks.every((c) => c.tokens <= 64));
    assert.equal(result.stats?.documents, 2);
    assert.equal(result.estimatedChunks, result.stats?.chunks);
    assert.equal(result.tokenizer?.approximate, true);
    assert.ok(result.warnings.some((w) => w.code === "approximate-tokenizer"));
  } finally {
    await v.done();
  }
});

test("PUT /dataset-uploads 거부: 상한 초과 413(Content-Length · 스트림), 형식 415, 이름 없음 400, 잘못된 uploadId 400, 디스크 부족 507", async () => {
  const v = await tempVolume();
  try {
    const big = await request(app(v.ctx)).put("/dataset-uploads").query({ name: "big.txt" }).send("x".repeat(5000));
    assert.equal(big.status, 413);
    assert.equal(big.body.code, "too-large");
    // Content-Length 없이(청크 전송) 흘려도 상한에서 멈춘다.
    const listening = app(v.ctx).listen(0, "127.0.0.1");
    await once(listening, "listening");
    try {
      const { port } = listening.address() as AddressInfo;
      const status = await new Promise<number>((resolve, reject) => {
        const put = http.request({ host: "127.0.0.1", port, method: "PUT", path: "/dataset-uploads?name=chunked.txt" }, (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        });
        put.on("error", reject);
        for (let i = 0; i < 10; i += 1) put.write("y".repeat(1000));
        put.end();
      });
      assert.equal(status, 413);
    } finally {
      listening.close();
    }
    const exe = await request(app(v.ctx)).put("/dataset-uploads").query({ name: "run.exe" }).send("MZ");
    assert.equal(exe.status, 415);
    assert.equal(exe.body.code, "unsupported-format");
    assert.equal((await request(app(v.ctx)).put("/dataset-uploads").send("x")).status, 400);
    assert.equal((await request(app(v.ctx)).put("/dataset-uploads").query({ name: "a.txt", uploadId: "../x" }).send("x")).status, 400);
    const full = await request(app(v.ctx, { reserveBytes: Number.MAX_SAFE_INTEGER })).put("/dataset-uploads").query({ name: "a.txt" }).send("x");
    assert.equal(full.status, 507);
    assert.equal(full.body.code, "insufficient-storage");
    // 거부된 업로드는 아무것도 남기지 않는다.
    assert.deepEqual(await readdir(uploadsRoot(v.dataDir)), []);
  } finally {
    await v.done();
  }
});

test("GET /dataset-folders: 최상위 목록에서 pgdata 를 숨기고, pgdata · 볼륨 밖 · 없는 경로를 거부한다", async () => {
  const v = await tempVolume();
  try {
    await mkdir(path.join(v.dataDir, "pgdata"), { recursive: true });
    await mkdir(path.join(v.dataDir, "workspace", "p", "docs"), { recursive: true });
    await writeFile(path.join(v.dataDir, "workspace", "p", "docs", "a.md"), "# a");
    const server = app(v.ctx);
    const root = await request(server).get("/dataset-folders");
    assert.equal(root.status, 200);
    assert.deepEqual(
      root.body.entries.map((e: { name: string }) => e.name),
      ["workspace"]
    );
    const docs = await request(server).get("/dataset-folders").query({ path: "workspace/p/docs" });
    assert.deepEqual(docs.body.entries, [{ name: "a.md", path: "workspace/p/docs/a.md", kind: "file", size: 3, format: "markdown" }]);
    assert.equal((await request(server).get("/dataset-folders").query({ path: "pgdata" })).status, 403);
    assert.equal((await request(server).get("/dataset-folders").query({ path: "../.." })).status, 400);
    assert.equal((await request(server).get("/dataset-folders").query({ path: "missing" })).status, 404);

    const preview = await request(server)
      .post("/datasets/preview")
      .send({ source: { kind: "folder", path: "workspace/p/docs", include: [], exclude: [] }, limit: 5 });
    assert.equal(preview.status, 200);
    assert.deepEqual(
      preview.body.documents.map((d: { docId: string }) => d.docId),
      ["a.md"]
    );
    assert.equal(preview.body.chunks.length, 0);
    assert.equal(preview.body.stats, null);
    const blocked = await request(server)
      .post("/datasets/preview")
      .send({ source: { kind: "folder", path: "pgdata", include: [], exclude: [] } });
    assert.equal(blocked.status, 403);
  } finally {
    await v.done();
  }
});

test("POST /datasets/preview: 잘못된 본문 · 성립하지 않는 청킹은 400, 표본 상한을 넘으면 truncated-preview 와 비율 추정", async () => {
  const v = await tempVolume();
  try {
    const server = app(v.ctx, { maxBytes: 1_000_000 });
    assert.equal((await request(server).post("/datasets/preview").send({ source: { kind: "nope" } })).status, 400);
    const rows = Array.from({ length: 30 }, (_, i) => `${i},제목 ${i},본문 ${i} 입니다`).join("\n");
    const upload = await request(server).put("/dataset-uploads").query({ name: "rows.csv" }).send(`id,title,body\n${rows}\n`);
    const source = { kind: "upload", uploadId: upload.body.uploadId, files: ["rows.csv"] };
    const bad = await request(server)
      .post("/datasets/preview")
      .send({ source, chunking: { ...chunking, overlapTokens: 64 } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "invalid-request");
    const result = await request(server)
      .post("/datasets/preview")
      .send({ source, chunking, limit: 10, mapping: { title: "{title}", body: "{body}", embedText: "", sourceId: "{id}" } });
    assert.equal(result.status, 200);
    const body = result.body as DatasetPreviewResponse;
    assert.equal(body.documents.length, 10);
    assert.equal(body.documents[3]?.title, "제목 3");
    assert.ok(body.warnings.some((w) => w.code === "truncated-preview"));
    // 행 하나 = 청크 하나: 30행 추정.
    assert.equal(body.estimatedChunks, 30);
  } finally {
    await v.done();
  }
});

test("POST /datasets/preview(HF): datasets-server 표본 · gated · no-parquet 안내 · 행 상한을 적용한 총 행 수", async () => {
  const { hf } = mockHf({
    revision: "s",
    parquet: false,
    gated: true,
    files: [],
    splits: { gated: true, access: "granted", configs: [{ config: "default", splits: [{ split: "train", rows: 500 }] }] },
    preview: { columns: [{ name: "text", type: "string" }], rows: [{ text: "첫 글" }, { text: "둘째 글" }], offset: 0, total: 500, truncated: true }
  });
  const v = await tempVolume(hf);
  try {
    const result = await request(app(v.ctx))
      .post("/datasets/preview")
      .send({ source: { kind: "huggingface", repo: "owner/name", config: "default", split: "train", maxRows: 100 }, chunking });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const body = result.body as DatasetPreviewResponse;
    assert.equal(body.totalRows, 100);
    assert.deepEqual(
      body.warnings.map((w) => w.code).sort(),
      ["approximate-tokenizer", "gated-dataset", "no-parquet", "truncated-preview"]
    );
    assert.deepEqual(
      body.documents.map((d) => d.body),
      ["첫 글", "둘째 글"]
    );
    assert.equal(body.estimatedChunks, 100);
  } finally {
    await v.done();
  }
});
