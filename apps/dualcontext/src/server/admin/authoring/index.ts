import express from "express";
import type { RoutingCheckRequest, RoutingQueryImportRequest } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import { CheckQueueFull, runEmbeddingCheck, type CheckRunner } from "../../authoring/check/index.js";
import { createFinding, deleteFinding, listFindings, updateFinding } from "../../authoring/findings/index.js";
import { lintDraft } from "../../authoring/lint/index.js";
import { createQueries, deleteQuery, fromRouteEvalSet, importQueries, labelFromRun, listQueries, queryCandidates, updateQuery } from "../../authoring/queries/index.js";
import { listResearchers } from "../researchers/index.js";
import { checkRequest, embeddingCheckRequest, findingInput, findingPatch, findingsFilter, importRequest, lintRequest, queryInputs, queryPatch, runLabel } from "./schema.js";

/**
 * 점검 요청은 질의 세트를 실어 100kb(express.json 기본 상한)를 넘을 수 있다. admin/index.ts 가 전역 express.json() **앞에** 이 파서를
 * 이 라우터의 경로에 붙이면 큰 본문을 받는다(전역 파서는 이미 읽은 본문을 건너뛴다). 붙이지 않으면 100kb 상한 그대로다.
 */
export const authoringBodyLimit = "4mb";
export const authoringBodyPaths = ["/authoring", "/routing-queries", "/router/preview"];
export const authoringBodyParser = () => express.json({ limit: authoringBodyLimit });

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const idOf = (value: string | string[] | undefined) => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : null);

/**
 * 라우팅 작성 지원 — 점검 · 질의 · 정적 검사 · 분석 기록(담당 E). 계약: dualcontext_domain 의 authoring/api.ts.
 * POST /router/preview 의 초안 확장은 admin/router 가 맡는다(같은 담당).
 */
export function authoringRouter(deps: Deps, checks: CheckRunner) {
  const { pool } = deps;
  const router = express.Router();

  router.post("/authoring/lint", async (request, response) => {
    const parsed = lintRequest.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    response.json(await lintDraft(deps, parsed.data.draft));
  });

  // 임베딩 단계만(동기). 글을 고칠 때마다 다시 부른다. 저장 값 · 임베딩 캐시는 바뀌지 않는다.
  router.post("/authoring/embedding-check", async (request, response) => {
    const parsed = embeddingCheckRequest.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    const started = Date.now();
    try {
      response.json({ ...(await runEmbeddingCheck(deps, parsed.data)), ms: Date.now() - started });
    } catch (error) {
      response.status(502).json({ error: errorText(error) });
    }
  });

  router.post("/authoring/checks/estimate", async (request, response) => {
    const parsed = checkRequest.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    response.json(await checks.estimate(parsed.data as RoutingCheckRequest));
  });

  router.post("/authoring/checks", async (request, response) => {
    const parsed = checkRequest.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    try {
      response.status(202).json(await checks.start(parsed.data as RoutingCheckRequest));
    } catch (error) {
      if (error instanceof CheckQueueFull) return void response.status(429).json({ error: "check-queue-full", message: error.message });
      throw error;
    }
  });

  // researcherId 가 없으면 새 초안 기록(researcher_id null).
  router.get("/authoring/checks", async (request, response) => {
    const raw = request.query.researcherId;
    const researcherId = raw === undefined || raw === "" ? null : idOf(raw as string);
    if (raw !== undefined && raw !== "" && researcherId === null) return void response.status(400).json({ error: "researcherId must be an integer" });
    response.json(await checks.list(researcherId));
  });

  router.get("/authoring/checks/:id", async (request, response) => {
    const id = idOf(request.params.id);
    const check = id === null ? null : await checks.get(id);
    if (!check) return void response.status(404).json({ error: "not found" });
    response.json(check);
  });

  router.post("/authoring/checks/:id/cancel", async (request, response) => {
    const id = idOf(request.params.id);
    const check = id === null ? null : await checks.cancel(id);
    if (!check) return void response.status(404).json({ error: "not found" });
    response.status(202).json(check);
  });

  router.post("/authoring/checks/:id/rerun", async (request, response) => {
    const id = idOf(request.params.id);
    let check;
    try {
      check = id === null ? null : await checks.rerun(id);
    } catch (error) {
      if (error instanceof CheckQueueFull) return void response.status(429).json({ error: "check-queue-full", message: error.message });
      throw error;
    }
    if (!check) return void response.status(404).json({ error: "not found" });
    response.status(202).json(check);
  });

  // researcherId=<id> 이면 그 조사원 세트(includeCommon=1 이면 공통 세트 포함), researcherId=common 이면 공통 세트.
  router.get("/routing-queries", async (request, response) => {
    const raw = request.query.researcherId;
    const researcherId = raw === "common" ? null : idOf(raw as string | undefined);
    if (raw !== "common" && researcherId === null) return void response.status(400).json({ error: "researcherId must be an integer or common" });
    response.json(await listQueries(pool, researcherId, { includeCommon: request.query.includeCommon === "1" || request.query.includeCommon === "true" }));
  });

  router.post("/routing-queries", async (request, response) => {
    const parsed = queryInputs.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    response.status(201).json(await createQueries(pool, Array.isArray(parsed.data) ? parsed.data : [parsed.data]));
  });

  router.get("/routing-queries/candidates", async (request, response) => {
    const researcherId = idOf(request.query.researcherId as string | undefined);
    if (researcherId === null) return void response.status(400).json({ error: "researcherId must be an integer" });
    const limit = Math.min(200, Math.max(1, idOf(request.query.limit as string | undefined) ?? 50));
    response.json(await queryCandidates(pool, researcherId, limit));
  });

  // 계약 모양(items) 또는 기존 평가 세트 파일 모양(format "route-eval-set", entries: route-eval-set.json 의 배열 그대로).
  router.post("/routing-queries/import", async (request, response) => {
    const parsed = importRequest.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    const body = parsed.data;
    let items: Pick<RoutingQueryImportRequest, "items">["items"];
    if ("entries" in body) {
      const researchers = await listResearchers(pool);
      const target = body.researcherId === null ? null : researchers.find((researcher) => researcher.id === body.researcherId);
      if (target === undefined) return void response.status(404).json({ error: "researcher not found" });
      items = fromRouteEvalSet(body.entries, target, researchers);
    } else items = body.items;
    response.status(201).json(await importQueries(pool, { researcherId: body.researcherId, set: body.set, items }));
  });

  router.post("/routing-queries/from-run", async (request, response) => {
    const parsed = runLabel.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    const created = await labelFromRun(pool, parsed.data);
    if (!created) return void response.status(404).json({ error: "run or researcher not found" });
    response.status(201).json(created);
  });

  router.put("/routing-queries/:id", async (request, response) => {
    const id = idOf(request.params.id);
    const parsed = queryPatch.safeParse(request.body);
    if (id === null || !parsed.success) return void response.status(400).json({ error: parsed.success ? "bad id" : parsed.error.message });
    const updated = await updateQuery(pool, id, parsed.data);
    if (!updated) return void response.status(404).json({ error: "not found" });
    response.json(updated);
  });

  router.delete("/routing-queries/:id", async (request, response) => {
    const id = idOf(request.params.id);
    if (id === null || !(await deleteQuery(pool, id))) return void response.status(404).json({ error: "not found" });
    response.status(204).end();
  });

  router.get("/routing-findings", async (request, response) => {
    const parsed = findingsFilter.safeParse(request.query);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    response.json(await listFindings(pool, parsed.data));
  });

  router.post("/routing-findings", async (request, response) => {
    const parsed = findingInput.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    response.status(201).json(await createFinding(pool, parsed.data));
  });

  router.put("/routing-findings/:id", async (request, response) => {
    const id = idOf(request.params.id);
    const parsed = findingPatch.safeParse(request.body);
    if (id === null || !parsed.success) return void response.status(400).json({ error: parsed.success ? "bad id" : parsed.error.message });
    const updated = await updateFinding(pool, id, parsed.data);
    if (!updated) return void response.status(404).json({ error: "not found" });
    response.json(updated);
  });

  router.delete("/routing-findings/:id", async (request, response) => {
    const id = idOf(request.params.id);
    if (id === null || !(await deleteFinding(pool, id))) return void response.status(404).json({ error: "not found" });
    response.status(204).end();
  });

  return router;
}
