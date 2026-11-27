import express from "express";
import type pg from "pg";
import { z } from "zod";
import { HfError, httpStatusOf, type HfClient } from "../../huggingface/index.js";
import { isRepoId } from "../../huggingface/hub/parse.js";
import { redact } from "../../huggingface/errors/index.js";
import { readHfSettings, writeHfSettings } from "../../huggingface/token/index.js";

// 토큰: 공백 없는 1~512자. 형식 오류여도 응답에 입력값을 되돌려 주지 않는다(zod 메시지 대신 고정 코드).
const settingsBody = z.object({ token: z.string().trim().max(512).regex(/^\S*$/).optional(), clear: z.boolean().optional() }).strict();

const datasetParam = (value: unknown): string | null => (typeof value === "string" && isRepoId(value) ? value : null);
const nameParam = (value: unknown): string | null => (typeof value === "string" && value.length > 0 && value.length <= 200 ? value : null);
const intParam = (value: unknown, fallback: number): number => {
  const parsed = typeof value === "string" && /^\d{1,9}$/.test(value) ? Number(value) : fallback;
  return parsed;
};

/** HfError → { error: 코드, message, access? }. 그 밖의 오류는 502 upstream(메시지는 가린다). */
function sendError(response: express.Response, error: unknown): void {
  if (error instanceof HfError) {
    response.status(httpStatusOf(error.code)).json({ error: error.code, message: redact(error.message), ...(error.access ? { access: error.access } : {}) });
    return;
  }
  response.status(502).json({ error: "upstream", message: redact(error instanceof Error ? error.message : String(error)) });
}

/**
 * 허깅페이스 설정 · 탐색(담당 B). 계약: dualcontext_domain 의 huggingface/index.ts.
 * GET/PUT /settings/huggingface, POST /settings/huggingface/verify, GET /hf/search, GET /hf/splits, GET /hf/preview.
 * 토큰 값은 어떤 응답 · 로그에도 넣지 않는다. 오류 본문: { error: HfErrorCode | "invalid-body" | "invalid-query", message?, access? }.
 */
export function huggingfaceRouter(pool: pg.Pool, hf: HfClient) {
  const router = express.Router();

  router.get("/settings/huggingface", async (_request, response) => {
    response.json(await readHfSettings(pool));
  });

  router.put("/settings/huggingface", async (request, response) => {
    const parsed = settingsBody.safeParse(request.body ?? {});
    if (!parsed.success) return void response.status(400).json({ error: "invalid-body" });
    response.json(await writeHfSettings(pool, parsed.data));
  });

  router.post("/settings/huggingface/verify", async (_request, response) => {
    try {
      response.json(await hf.whoami());
    } catch (error) {
      sendError(response, error);
    }
  });

  router.get("/hf/search", async (request, response) => {
    const q = typeof request.query.q === "string" ? request.query.q.slice(0, 200) : "";
    try {
      response.json(await hf.search(q, intParam(request.query.limit, 20)));
    } catch (error) {
      sendError(response, error);
    }
  });

  router.get("/hf/splits", async (request, response) => {
    const dataset = datasetParam(request.query.dataset);
    if (!dataset) return void response.status(400).json({ error: "invalid-query" });
    // revision(선택): 데이터셋에 고정한 commit · 브랜치 · 태그. 주면 그 기준의 분할을 돌려준다(빈 값은 지금 main).
    const revision = request.query.revision === undefined || request.query.revision === "" ? undefined : nameParam(request.query.revision);
    if (revision === null) return void response.status(400).json({ error: "invalid-query" });
    try {
      response.json(await hf.splits(dataset, revision));
    } catch (error) {
      sendError(response, error);
    }
  });

  router.get("/hf/preview", async (request, response) => {
    const dataset = datasetParam(request.query.dataset);
    const config = nameParam(request.query.config);
    const split = nameParam(request.query.split);
    if (!dataset || !config || !split) return void response.status(400).json({ error: "invalid-query" });
    try {
      response.json(await hf.preview({ dataset, config, split, offset: intParam(request.query.offset, 0), length: Math.min(100, Math.max(1, intParam(request.query.length, 20))) }));
    } catch (error) {
      sendError(response, error);
    }
  });

  return router;
}

/**
 * JSON 본문 파싱 오류 처리기. adminRouter 의 express.json() 뒤에 붙인다(공유 파일이라 통합자가 붙인다).
 * Node 의 JSON.parse 오류 메시지는 입력 앞부분을 담으므로(`Unexpected token … "hf_…" is not valid JSON`) 기본 처리기에 넘기면
 * 깨진 PUT 본문의 토큰이 응답 · stderr 로 나간다. 여기서는 고정 코드만 돌려준다.
 */
export function jsonBodyErrorHandler(error: unknown, _request: express.Request, response: express.Response, next: express.NextFunction): void {
  const type = (error as { type?: unknown } | null)?.type;
  if (type === "entity.parse.failed" || type === "entity.too.large" || error instanceof SyntaxError) {
    response.status(type === "entity.too.large" ? 413 : 400).json({ error: "invalid-body" });
    return;
  }
  next(error);
}
