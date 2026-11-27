// 업로드 지우기 계약(결함: 업로드를 지우는 경로가 없어 데이터셋을 지워도 파일이 24시간 남았다). 실제 DB(DUALCONTEXT_TEST_DATABASE_URL)에서만 돈다.
// DELETE /dataset-uploads/:id · /:id/files/:name(참조 중이면 409 upload-in-use) + DELETE /datasets/:id 뒤 참조 없는 업로드 정리.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import express from "express";
import type pg from "pg";
import request from "supertest";
import { datasetChunkingDefaults, datasetEmbeddingDefaults, type DatasetUploadResponse } from "dualcontext_domain/common";
import { createDatasetBuilder, type DatasetBuilder } from "../../../datasets/build/index.js";
import { uploadsRoot } from "../../../datasets/sources/upload/index.js";
import { createTestSchema, mockModel, skipWithoutDatabase } from "../../../datasets/testing/index.js";
import type { DatasetContext } from "../../../datasets/types.js";
import type { HfClient } from "../../../huggingface/index.js";
import { datasetsRouter } from "../../datasets/index.js";
import { datasetUploadsRouter } from "./index.js";

let pool: pg.Pool;
let drop: () => Promise<void> = async () => undefined;
let dataDir = "";
let builder: DatasetBuilder;
let server: express.Express;

before(async () => {
  if (skipWithoutDatabase) return;
  ({ pool, drop } = await createTestSchema(`dc_dsupdel_${process.pid}`));
  dataDir = await mkdtemp(path.join(os.tmpdir(), "dsc-updel-"));
  const { model } = mockModel({ defaultModel: "m", dims: { m: 4 } });
  const ctx: DatasetContext = { pool, model, dataDir, hf: {} as HfClient };
  builder = createDatasetBuilder(ctx);
  server = express();
  server.use(datasetUploadsRouter(ctx, { maxBytes: 4096 }));
  server.use(express.json());
  server.use(datasetsRouter(ctx, builder));
});
after(async () => {
  if (skipWithoutDatabase) return;
  await builder.close();
  await drop();
  await rm(dataDir, { recursive: true, force: true });
});

const upload = async (name: string, text: string, uploadId?: string) => {
  const response = await request(server).put("/dataset-uploads").query({ name, ...(uploadId ? { uploadId } : {}) }).send(text);
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return (response.body as DatasetUploadResponse).uploadId;
};
const files = async (uploadId: string) => readdir(path.join(uploadsRoot(dataDir), uploadId)).catch(() => null);
const dataset = (name: string, uploadId: string) => ({
  name,
  source: { kind: "upload", uploadId, files: ["a.md"] },
  mapping: null,
  chunking: datasetChunkingDefaults,
  embedding: { ...datasetEmbeddingDefaults, model: "m", dimensions: 4 }
});

test("DELETE /dataset-uploads/:id/files/:name: 파일 하나를 지우고 마지막 파일이면 폴더도, 형식이 틀리면 400, 없으면 204", { skip: skipWithoutDatabase }, async () => {
  const id = await upload("a.md", "# a");
  await upload("b.md", "# b", id);
  assert.equal((await request(server).delete(`/dataset-uploads/${id}/files/a.md`)).status, 204);
  assert.deepEqual(await files(id), ["b.md"]);
  assert.equal((await request(server).delete(`/dataset-uploads/${id}/files/a.md`)).status, 204, "이미 없는 파일도 204");
  const badName = await request(server).delete(`/dataset-uploads/${id}/files/.hidden`);
  assert.equal(badName.status, 400);
  assert.equal(badName.body.code, "invalid-name");
  assert.equal((await request(server).delete("/dataset-uploads/not-an-id")).body.code, "invalid-upload");
  assert.equal((await request(server).delete(`/dataset-uploads/${id}/files/b.md`)).status, 204);
  assert.equal(await files(id), null, "마지막 파일을 지우면 업로드 폴더도 없다");
});

test("DELETE /dataset-uploads/:id: 데이터셋이 가리키면 409 upload-in-use(usedBy), 아니면 폴더째 지우고 다시 불러도 204", { skip: skipWithoutDatabase }, async () => {
  const used = await upload("a.md", "# a");
  const created = await request(server).post("/datasets").send(dataset("updel-used", used));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  for (const target of [`/dataset-uploads/${used}`, `/dataset-uploads/${used}/files/a.md`]) {
    const refused = await request(server).delete(target);
    assert.equal(refused.status, 409, target);
    assert.equal(refused.body.code, "upload-in-use");
    assert.deepEqual(refused.body.usedBy, [{ id: created.body.id, name: "updel-used" }]);
  }
  assert.deepEqual(await files(used), ["a.md"], "참조 중인 파일은 남는다");

  const free = await upload("c.md", "# c");
  assert.equal((await request(server).delete(`/dataset-uploads/${free}`)).status, 204);
  assert.equal(await files(free), null);
  assert.equal((await request(server).delete(`/dataset-uploads/${free}`)).status, 204);
});

test("DELETE /datasets/:id: 다른 데이터셋이 같은 업로드를 가리키면 남기고, 마지막 참조가 지워지면 업로드도 지운다", { skip: skipWithoutDatabase }, async () => {
  const id = await upload("a.md", "# a");
  const first = await request(server).post("/datasets").send(dataset("updel-1", id));
  const second = await request(server).post("/datasets").send(dataset("updel-2", id));
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal((await request(server).delete(`/datasets/${first.body.id}`)).status, 204);
  assert.deepEqual(await files(id), ["a.md"], "아직 updel-2 가 가리킨다");
  assert.equal((await request(server).delete(`/datasets/${second.body.id}`)).status, 204);
  assert.equal(await files(id), null, "참조가 없어지면 지운다");
});
