import express from "express";
import type { DatasetContext } from "../../datasets/types.js";

/**
 * 데이터셋 출처 탐색 · 미리보기(담당 C). 계약: dualcontext_domain 의 dataset/api.ts.
 * GET /dataset-folders, GET /dataset-tables, POST /datasets/preview(청킹 표본은 datasets/tokenizer · datasets/chunk 로 채운다).
 * 업로드(PUT /dataset-uploads)는 원시 본문이라 express.json 앞에 붙는 uploads/ 가 맡는다.
 */
export function datasetSourcesRouter(ctx: DatasetContext) {
  const router = express.Router();
  const pending = (_request: express.Request, response: express.Response) => void response.status(501).json({ error: "not implemented" });
  router.get("/dataset-folders", pending);
  router.get("/dataset-tables", pending);
  router.post("/datasets/preview", pending);
  return router;
}
