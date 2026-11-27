import express from "express";
import { datasetSearchDefaults } from "dualcontext_domain/common";
import type { DatasetBuilder } from "../../datasets/build/index.js";
import { embeddingProblem } from "../../datasets/build/index.js";
import { probeDimensions } from "../../datasets/embedding/index.js";
import { cleanupUpload } from "../../datasets/sources/upload/remove.js";
import { DatasetInvalid, DatasetNameTaken, deleteDataset, getBuild, getDataset, listBuilds, listDatasets, saveDataset } from "../../datasets/model/index.js";
import { DatasetNotReady, searchDataset } from "../../datasets/search/index.js";
import type { DatasetContext } from "../../datasets/types.js";
import { ModelNotConfigured } from "../../model/index.js";
import { withUsage } from "../../tokens/scope/index.js";
import { datasetBuildSchema, datasetInputSchema, datasetProbeSchema, datasetSearchSchema } from "./schema.js";

const idOf = (value: string | string[] | undefined) => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : null);

/**
 * 데이터셋 · 빌드 · 시험 검색(담당 D). 계약: dualcontext_domain 의 dataset/api.ts.
 * GET/POST /datasets, GET/PUT/DELETE /datasets/:id, POST /datasets/probe,
 * POST/GET /datasets/:id/builds, GET /datasets/:id/builds/:buildId, POST /datasets/:id/builds/:buildId/cancel, POST /datasets/:id/search.
 * POST /datasets/preview 는 dataset-sources(담당 C)가 먼저 붙어 가져간다.
 */
export function datasetsRouter(ctx: DatasetContext, builder: DatasetBuilder) {
  const router = express.Router();
  const { pool } = ctx;

  /** 저장 공통: 입력 검사 → 임베딩 차원 검사 → 저장(이름 중복 409, 저장할 수 없는 상태 400). */
  const save = async (id: number | null, request: express.Request, response: express.Response) => {
    const parsed = datasetInputSchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    const problem = parsed.data.source.kind === "table" ? null : embeddingProblem(parsed.data.embedding);
    if (problem) return void response.status(400).json({ error: problem });
    try {
      const saved = await saveDataset(pool, id, parsed.data);
      response.status(id === null ? 201 : 200).json(saved);
    } catch (error) {
      if (error instanceof DatasetNameTaken) return void response.status(409).json({ error: error.message });
      if (error instanceof DatasetInvalid) return void response.status(id !== null && error.message === "dataset not found" ? 404 : 400).json({ error: error.message });
      throw error;
    }
  };

  router.get("/datasets", async (_request, response) => {
    response.json(await listDatasets(pool));
  });

  router.post("/datasets", (request, response) => save(null, request, response));

  router.post("/datasets/probe", async (request, response) => {
    const parsed = datasetProbeSchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    try {
      const probed = await withUsage({ stage: "dataset-build" }, () => probeDimensions(ctx.model, parsed.data.model, parsed.data.documentPrefix ?? ""));
      const model = parsed.data.model.trim() !== "" ? parsed.data.model : (await ctx.model.settings()).embedding.model;
      response.json({ model, ...probed });
    } catch (error) {
      if (error instanceof ModelNotConfigured) return void response.status(400).json({ error: error.message });
      response.status(502).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  router.get("/datasets/:id", async (request, response) => {
    const id = idOf(request.params.id);
    const dataset = id === null ? null : await getDataset(pool, id);
    if (!dataset) return void response.status(404).json({ error: "dataset not found" });
    response.json(dataset);
  });

  router.put("/datasets/:id", async (request, response) => {
    const id = idOf(request.params.id);
    if (id === null) return void response.status(404).json({ error: "dataset not found" });
    await save(id, request, response);
  });

  router.delete("/datasets/:id", async (request, response) => {
    const id = idOf(request.params.id);
    if (id === null) return void response.status(404).json({ error: "dataset not found" });
    const dataset = await getDataset(pool, id);
    if (!dataset) return void response.status(204).end();
    if (dataset.usedBy.length > 0) return void response.status(409).json({ error: "dataset is used by researchers", usedBy: dataset.usedBy });
    // 진행 중 빌드를 먼저 멈춘다(그 빌드 테이블은 취소가 지운다).
    for (const build of await listBuilds(pool, id, 200)) {
      if (!["ready", "failed", "cancelled"].includes(build.status)) await builder.cancel(id, build.id);
    }
    const result = await deleteDataset(pool, id);
    if (!result.deleted) return void response.status(409).json({ error: "dataset is used by researchers", usedBy: result.usedBy });
    // 업로드 출처면 다른 데이터셋이 그 업로드를 가리키지 않을 때 파일도 지운다(실패는 24시간 청소에 맡긴다).
    if (dataset.source.kind === "upload") await cleanupUpload(ctx, dataset.source.uploadId);
    response.status(204).end();
  });

  router.get("/datasets/:id/builds", async (request, response) => {
    const id = idOf(request.params.id);
    if (id === null || !(await getDataset(pool, id))) return void response.status(404).json({ error: "dataset not found" });
    const limit = Number(request.query.limit ?? 20);
    response.json(await listBuilds(pool, id, Number.isInteger(limit) ? limit : 20));
  });

  router.post("/datasets/:id/builds", async (request, response) => {
    const id = idOf(request.params.id);
    if (id === null || !(await getDataset(pool, id))) return void response.status(404).json({ error: "dataset not found" });
    const parsed = datasetBuildSchema.safeParse(request.body ?? {});
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    try {
      response.status(202).json(await builder.start(id, parsed.data));
    } catch (error) {
      if (error instanceof DatasetInvalid) return void response.status(400).json({ error: error.message });
      throw error;
    }
  });

  router.get("/datasets/:id/builds/:buildId", async (request, response) => {
    const id = idOf(request.params.id);
    const buildId = idOf(request.params.buildId);
    const build = id === null || buildId === null ? null : await getBuild(pool, id, buildId);
    if (!build) return void response.status(404).json({ error: "build not found" });
    response.json(build);
  });

  router.post("/datasets/:id/builds/:buildId/cancel", async (request, response) => {
    const id = idOf(request.params.id);
    const buildId = idOf(request.params.buildId);
    const build = id === null || buildId === null ? null : await getBuild(pool, id, buildId);
    if (!build || id === null || buildId === null) return void response.status(404).json({ error: "build not found" });
    const cancelled = await builder.cancel(id, buildId);
    if (!cancelled) return void response.status(409).json({ error: `build already ${build.status}` });
    response.status(202).json(cancelled);
  });

  router.post("/datasets/:id/search", async (request, response) => {
    const id = idOf(request.params.id);
    if (id === null || !(await getDataset(pool, id))) return void response.status(404).json({ error: "dataset not found" });
    const parsed = datasetSearchSchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    const { query, topK, perDoc, minScore, identifierSearch } = parsed.data;
    try {
      const result = await withUsage({ stage: "dataset-build" }, () =>
        searchDataset(ctx, id, query, {
          topK: topK ?? datasetSearchDefaults.topK,
          ...(perDoc !== undefined ? { perDoc } : {}),
          ...(minScore !== undefined ? { minScore } : {}),
          ...(identifierSearch !== undefined ? { identifierSearch } : {})
        })
      );
      response.json(result);
    } catch (error) {
      if (error instanceof DatasetNotReady) return void response.status(409).json({ error: error.message });
      if (error instanceof ModelNotConfigured) return void response.status(400).json({ error: error.message });
      throw error;
    }
  });

  return router;
}
