import express from "express";
import { datasetLimitDefaults } from "dualcontext_domain/common";
import { SourceError } from "../../../datasets/sources/errors/index.js";
import { saveUpload } from "../../../datasets/sources/upload/index.js";
import { deleteUpload, deleteUploadFile } from "../../../datasets/sources/upload/remove.js";
import type { DatasetContext } from "../../../datasets/types.js";
import { sendSourceError } from "../respond.js";

/**
 * `PUT /dataset-uploads?name=<파일 이름>[&uploadId=<id>]`(담당 C): 본문 원시 바이트를 스트리밍 저장한다(201 DatasetUploadResponse).
 * admin/index.ts 가 express.json() **앞에** 붙인다: Content-Type 이 application/json 인 .json 파일도 JSON 파서가 먼저 읽지 않게 한다.
 * 이 라우터는 본문을 직접 스트림으로 읽는다(body parser 를 쓰지 않는다). 크기 상한 초과는 413, 형식 미지원 415, 디스크 부족 507, 없는 uploadId 404.
 * 본문을 다 읽기 전에 거부하면 `Connection: close` 로 답하고 연결을 닫는다(남은 본문을 끝까지 받지 않는다).
 * options 는 시험용(상한 · 디스크 여유). 기본 상한은 데이터셋 파일 상한 출발값(100MB).
 *
 * `DELETE /dataset-uploads/:uploadId` — 업로드 폴더째 지운다(204, 없어도 204). `DELETE /dataset-uploads/:uploadId/files/:name` — 파일 하나(204,
 * 마지막 파일이면 폴더도). 둘 다 데이터셋이 그 업로드를 가리키면 409 { error, code: "upload-in-use", usedBy }, 형식이 틀린 id · 이름은 400.
 */
export function datasetUploadsRouter(ctx: DatasetContext, options: { maxBytes?: number; reserveBytes?: number } = {}) {
  const router = express.Router();
  router.put("/dataset-uploads", async (request, response) => {
    const name = typeof request.query.name === "string" ? request.query.name : "";
    const uploadId = typeof request.query.uploadId === "string" && request.query.uploadId !== "" ? request.query.uploadId : undefined;
    const header = request.headers["content-length"];
    const expectedBytes = typeof header === "string" && /^\d+$/.test(header) ? Number(header) : undefined;
    try {
      if (name.trim() === "") throw new SourceError("invalid-name", 400, "query parameter name is required");
      const result = await saveUpload(ctx, {
        ...(uploadId !== undefined ? { uploadId } : {}),
        name,
        body: request,
        maxBytes: options.maxBytes ?? datasetLimitDefaults.maxFileBytes,
        ...(expectedBytes !== undefined ? { expectedBytes } : {}),
        ...(options.reserveBytes !== undefined ? { reserveBytes: options.reserveBytes } : {})
      });
      response.status(201).json(result);
    } catch (error) {
      if (!request.readableEnded) response.set("Connection", "close");
      sendSourceError(response, error);
    }
  });
  router.delete("/dataset-uploads/:uploadId", async (request, response) => {
    try {
      await deleteUpload(ctx, request.params.uploadId);
      response.status(204).end();
    } catch (error) {
      sendSourceError(response, error);
    }
  });

  router.delete("/dataset-uploads/:uploadId/files/:name", async (request, response) => {
    try {
      await deleteUploadFile(ctx, request.params.uploadId, request.params.name);
      response.status(204).end();
    } catch (error) {
      sendSourceError(response, error);
    }
  });

  return router;
}
