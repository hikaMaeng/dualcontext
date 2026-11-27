import express from "express";
import { listFolder } from "../../datasets/sources/folder/index.js";
import { listTables } from "../../datasets/sources/table/index.js";
import type { DatasetContext } from "../../datasets/types.js";
import { buildPreview } from "./preview/index.js";
import { sendSourceError } from "./respond.js";
import { datasetPreviewSchema } from "./schema.js";

/**
 * 데이터셋 출처 탐색 · 미리보기(담당 C). 계약: dualcontext_domain 의 dataset/api.ts.
 * GET /dataset-folders, GET /dataset-tables, POST /datasets/preview(청킹 표본은 datasets/tokenizer · datasets/chunk 로 채운다).
 * 업로드(PUT /dataset-uploads)는 원시 본문이라 express.json 앞에 붙는 uploads/ 가 맡는다.
 * 오류: 잘못된 입력 400 { error }, 출처 오류는 SourceError 의 status · { error, code }(경로 400 · pgdata 403 · 없음 404 · 파일 수 413).
 */
export function datasetSourcesRouter(ctx: DatasetContext) {
  const router = express.Router();

  router.get("/dataset-folders", async (request, response) => {
    try {
      response.json(await listFolder(ctx, typeof request.query.path === "string" ? request.query.path : ""));
    } catch (error) {
      sendSourceError(response, error);
    }
  });

  router.get("/dataset-tables", async (_request, response) => {
    try {
      response.json(await listTables(ctx));
    } catch (error) {
      sendSourceError(response, error);
    }
  });

  router.post("/datasets/preview", async (request, response) => {
    const parsed = datasetPreviewSchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message, code: "invalid-request" });
    // 클라이언트가 끊으면 읽기를 멈춘다(큰 파일 · 원격 HF 읽기).
    const controller = new AbortController();
    response.once("close", () => {
      if (!response.writableFinished) controller.abort();
    });
    try {
      response.json(await buildPreview(ctx, parsed.data, controller.signal));
    } catch (error) {
      sendSourceError(response, error);
    }
  });

  return router;
}
