// 출처 라우터들의 오류 응답 한 곳. SourceError 는 그 status 와 { error, code }, 취소(연결 끊김)는 응답하지 않고, 나머지는 500 { error }.
import { HfError, httpStatusOf } from "../../huggingface/index.js";
import type express from "express";
import { isAbort } from "../../collect/abort/index.js";
import { SourceError, UploadInUse, UploadsBusy } from "../../datasets/sources/errors/index.js";

export function sendSourceError(response: express.Response, error: unknown): void {
  if (response.headersSent || response.destroyed) return;
  if (error instanceof HfError) return void response.status(httpStatusOf(error.code)).json({ error: error.code, message: error.message });
  if (error instanceof UploadInUse) return void response.status(error.status).json({ error: error.message, code: error.code, usedBy: error.usedBy });
  if (error instanceof SourceError || error instanceof UploadsBusy) return void response.status(error.status).json({ error: error.message, code: error.code });
  if (isAbort(error)) return void response.status(499).end();
  response.status(500).json({ error: error instanceof Error ? error.message : String(error) });
}
