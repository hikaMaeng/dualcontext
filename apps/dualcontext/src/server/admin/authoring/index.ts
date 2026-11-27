import express from "express";
import type { Deps } from "../../augment/index.js";
import type { CheckRunner } from "../../authoring/check/index.js";

/**
 * 라우팅 작성 지원 — 점검 · 질의 · 정적 검사 · 분석 기록(담당 E). 계약: dualcontext_domain 의 authoring/api.ts.
 * POST /router/preview 의 초안 확장은 admin/router 가 맡는다(같은 담당).
 */
export function authoringRouter(deps: Deps, checks: CheckRunner) {
  const router = express.Router();
  const pending = (_request: express.Request, response: express.Response) => void response.status(501).json({ error: "not implemented" });
  router.post("/authoring/lint", pending);
  router.post("/authoring/embedding-check", pending);
  router.post("/authoring/checks/estimate", pending);
  router.post("/authoring/checks", pending);
  router.get("/authoring/checks", pending);
  router.get("/authoring/checks/:id", pending);
  router.post("/authoring/checks/:id/cancel", pending);
  router.post("/authoring/checks/:id/rerun", pending);
  router.get("/routing-queries", pending);
  router.post("/routing-queries", pending);
  router.get("/routing-queries/candidates", pending);
  router.post("/routing-queries/import", pending);
  router.post("/routing-queries/from-run", pending);
  router.put("/routing-queries/:id", pending);
  router.delete("/routing-queries/:id", pending);
  router.get("/routing-findings", pending);
  router.post("/routing-findings", pending);
  router.put("/routing-findings/:id", pending);
  router.delete("/routing-findings/:id", pending);
  return router;
}
