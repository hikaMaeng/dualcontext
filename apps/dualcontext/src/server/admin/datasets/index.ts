import express from "express";
import type { DatasetBuilder } from "../../datasets/build/index.js";
import type { DatasetContext } from "../../datasets/types.js";

/**
 * 데이터셋 · 빌드 · 시험 검색(담당 D). 계약: dualcontext_domain 의 dataset/api.ts.
 * GET/POST /datasets, GET/PUT/DELETE /datasets/:id, POST /datasets/probe,
 * POST/GET /datasets/:id/builds, GET /datasets/:id/builds/:buildId, POST /datasets/:id/builds/:buildId/cancel, POST /datasets/:id/search.
 * POST /datasets/preview 는 dataset-sources(담당 C)가 먼저 붙어 가져간다.
 */
export function datasetsRouter(ctx: DatasetContext, builder: DatasetBuilder) {
  const router = express.Router();
  const pending = (_request: express.Request, response: express.Response) => void response.status(501).json({ error: "not implemented" });
  router.get("/datasets", pending);
  router.post("/datasets", pending);
  router.post("/datasets/probe", pending);
  router.get("/datasets/:id", pending);
  router.put("/datasets/:id", pending);
  router.delete("/datasets/:id", pending);
  router.get("/datasets/:id/builds", pending);
  router.post("/datasets/:id/builds", pending);
  router.get("/datasets/:id/builds/:buildId", pending);
  router.post("/datasets/:id/builds/:buildId/cancel", pending);
  router.post("/datasets/:id/search", pending);
  return router;
}
