import express from "express";
import type { Deps } from "../../augment/index.js";
import type { CheckRunner } from "../../authoring/check/index.js";
import type { DatasetContext } from "../../datasets/types.js";

/**
 * 라우팅 작성 지원 — 프로필 · 이웃 · 제안 · 질의 생성 · 운영 통계(담당 F). 계약: dualcontext_domain 의 authoring/api.ts.
 */
export function authoringAssistRouter(deps: Deps, datasets: DatasetContext, checks: CheckRunner) {
  const router = express.Router();
  const pending = (_request: express.Request, response: express.Response) => void response.status(501).json({ error: "not implemented" });
  router.post("/authoring/profile", pending);
  router.post("/authoring/neighbors", pending);
  router.post("/authoring/suggest", pending);
  router.post("/authoring/queries/generate", pending);
  router.get("/authoring/stats", pending);
  return router;
}
