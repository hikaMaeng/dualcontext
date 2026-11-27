import express from "express";
import type { DatasetContext } from "../../../datasets/types.js";

/**
 * `PUT /dataset-uploads?name=<파일 이름>[&uploadId=<id>]`(담당 C): 본문 원시 바이트를 스트리밍 저장한다(DatasetUploadResponse).
 * admin/index.ts 가 express.json() **앞에** 붙인다: Content-Type 이 application/json 인 .json 파일도 JSON 파서가 먼저 읽지 않게 한다.
 * 이 라우터는 본문을 직접 스트림으로 읽는다(body parser 를 쓰지 않는다). 크기 상한 초과는 413.
 */
export function datasetUploadsRouter(ctx: DatasetContext) {
  const router = express.Router();
  router.put("/dataset-uploads", (_request, response) => void response.status(501).json({ error: "not implemented" }));
  return router;
}
