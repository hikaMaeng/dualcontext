import express from "express";
import type { ZodType } from "zod";
import type { ResearcherDraft } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import type { CheckRunner } from "../../authoring/check/index.js";
import { routableResearchers } from "../../authoring/draft/index.js";
import { generateQueries } from "../../authoring/generate/index.js";
import { compareNeighbors, defaultSampleSize, profileDraft } from "../../authoring/profile/index.js";
import { AuthoringModelFormatError } from "../../authoring/quote/index.js";
import { operationalStats, ResearcherNotFound } from "../../authoring/stats/index.js";
import { CheckNotFound, CheckNotReady, suggest, SuggestRequestInvalid } from "../../authoring/suggest/index.js";
import { LegacyTableRejected } from "../../datasets/sources/table/guard.js";
import type { DatasetContext } from "../../datasets/types.js";
import { ModelNotConfigured } from "../../model/index.js";
import { createLedger } from "../../tokens/ledger/index.js";
import { withUsage } from "../../tokens/scope/index.js";
import { generateRequest, neighborsRequest, profileRequest, statsQuery, suggestRequest } from "./schema.js";

/**
 * 라우팅 작성 지원 — 프로필 · 이웃 · 제안 · 질의 생성 · 운영 통계(담당 F). 계약: dualcontext_domain 의 authoring/api.ts.
 * 모두 읽기 · 계산만 하고 저장하지 않는다(제안 · 생성 질의는 작성자가 받아들여 따로 저장한다). 모델 호출은 요청마다 토큰 장부를 만들어 응답 usage 에 싣는다.
 * 오류: 본문 검증 400 · 옛 테이블 관문 거부 400(code "table-not-allowed") · 조사원/점검 없음 404 · 점검 미완료 409 · 모델 응답 형식 오류 502(code "model-format") · 모델 미설정 503 · 그 밖 502.
 */
export function authoringAssistRouter(deps: Deps, datasets: DatasetContext, checks: CheckRunner) {
  const router = express.Router();

  /** 본문을 검증하고 장부를 단 작업을 돌려 응답한다. usage 가 true 면 응답에 장부를 싣는다. */
  const handle =
    <T>(schema: ZodType<T>, work: (body: T) => Promise<object>, usage: boolean) =>
    async (request: express.Request, response: express.Response) => {
      const parsed = schema.safeParse(request.method === "GET" ? request.query : request.body);
      if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
      const ledger = createLedger();
      try {
        const result = await withUsage({ ledger, stage: "authoring" }, () => work(parsed.data));
        response.json(usage ? { ...result, usage: ledger.snapshot() } : result);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof AuthoringModelFormatError) return void response.status(502).json({ error: message, code: "model-format", preview: error.preview });
        if (error instanceof ResearcherNotFound || error instanceof CheckNotFound) return void response.status(404).json({ error: message });
        if (error instanceof CheckNotReady) return void response.status(409).json({ error: message });
        if (error instanceof SuggestRequestInvalid) return void response.status(400).json({ error: message });
        // 옛 테이블 관문이 막은 설정(서비스 테이블 · 고정 형태 아님 · 고정 형태 밖 컬럼).
        if (error instanceof LegacyTableRejected) return void response.status(400).json({ error: message, code: error.code });
        if (error instanceof ModelNotConfigured) return void response.status(503).json({ error: message, code: "model-not-configured" });
        response.status(502).json({ error: message });
      }
    };

  router.post("/authoring/profile", handle(profileRequest, (body) => profileDraft(deps, datasets, body.draft as ResearcherDraft, body.sampleSize ?? defaultSampleSize), true));
  router.post("/authoring/neighbors", handle(neighborsRequest, (body) => compareNeighbors(deps, body.draft as ResearcherDraft, body.limit, { researchers: () => routableResearchers(deps.pool) }), false));
  router.post("/authoring/suggest", handle(suggestRequest, (body) => suggest(deps, checks, { ...body, draft: body.draft as ResearcherDraft }, datasets), true));
  router.post("/authoring/queries/generate", handle(generateRequest, (body) => generateQueries(deps, datasets, { ...body, draft: body.draft as ResearcherDraft }), true));
  router.get("/authoring/stats", handle(statsQuery, (query) => operationalStats(deps.pool, query.researcherId, query.runs), false));
  return router;
}
