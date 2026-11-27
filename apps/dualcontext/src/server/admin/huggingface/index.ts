import express from "express";
import type pg from "pg";
import type { HfClient } from "../../huggingface/index.js";

/**
 * 허깅페이스 설정 · 탐색(담당 B). 계약: dualcontext_domain 의 huggingface/index.ts.
 * GET/PUT /settings/huggingface, POST /settings/huggingface/verify, GET /hf/search, GET /hf/splits, GET /hf/preview.
 * 토큰 값은 어떤 응답 · 로그에도 넣지 않는다.
 */
export function huggingfaceRouter(pool: pg.Pool, hf: HfClient) {
  const router = express.Router();
  const pending = (_request: express.Request, response: express.Response) => void response.status(501).json({ error: "not implemented" });
  router.get("/settings/huggingface", pending);
  router.put("/settings/huggingface", pending);
  router.post("/settings/huggingface/verify", pending);
  router.get("/hf/search", pending);
  router.get("/hf/splits", pending);
  router.get("/hf/preview", pending);
  return router;
}
