import express from "express";
import { z } from "zod";
import { contextSizes } from "dualcontext_domain/common";
import { type Deps } from "../augment/index.js";
import { readDatabaseStatus } from "../db/index.js";
import { eventLoopSnapshot } from "../metrics/index.js";
import { runRegistry } from "../run/index.js";
import { aiServerRouter } from "./ai-server/index.js";
import { contextModeSchema, planOverrideSchema } from "../plan/config/index.js";
import { crawlRouter } from "./crawl/index.js";
import { planRouter } from "./plan/index.js";
import { proceduresRouter } from "./procedures/index.js";
import { researchersRouter } from "./researchers/index.js";
import { researcherGroupsRouter } from "./researcher-groups/index.js";
import { routerRouter } from "./router/index.js";
import { routersRouter } from "./routers/index.js";
import { runsRouter, startRun } from "./runs/index.js";
import { writersRouter } from "./writers/index.js";
import { createCheckRunner, type CheckRunner } from "../authoring/check/index.js";
import { createDatasetBuilder, type DatasetBuilder } from "../datasets/build/index.js";
import type { DatasetContext } from "../datasets/types.js";
import { createHfClient, type HfClient } from "../huggingface/index.js";
import { authoringBodyParser, authoringBodyPaths, authoringRouter } from "./authoring/index.js";
import { authoringAssistRouter } from "./authoring-assist/index.js";
import { datasetSourcesRouter } from "./dataset-sources/index.js";
import { datasetUploadsRouter } from "./dataset-sources/uploads/index.js";
import { datasetsRouter } from "./datasets/index.js";
import { huggingfaceRouter, jsonBodyErrorHandler } from "./huggingface/index.js";
import type { ProjectIdentity } from "../project/index.js";

/**
 * 서버에 하나씩 있는 장기 객체(만들 때는 아무것도 시작하지 않는다). 서버 진입점(index.ts)이 만들어 시작 · 종료를 맡고,
 * 관리 API 가 같은 것을 쓴다. 시험은 생략해도 된다(그때는 adminRouter 가 새로 만든다).
 */
export type AdminServices = { hf: HfClient; datasets: DatasetContext; datasetBuilder: DatasetBuilder; checkRunner: CheckRunner };

export function createAdminServices(deps: Deps): AdminServices {
  const hf = createHfClient(deps.pool);
  const datasets: DatasetContext = { pool: deps.pool, model: deps.model, dataDir: deps.dataDir, hf };
  return { hf, datasets, datasetBuilder: createDatasetBuilder(datasets), checkRunner: createCheckRunner(deps) };
}

/** 관리자 API. /api/admin 아래에 붙는다. 인증이 없으므로 게시 포트는 루프백으로만 연다. */
export function adminRouter(deps: Deps, services: AdminServices = createAdminServices(deps), project?: ProjectIdentity) {
  const router = express.Router();
  // 원시 본문 업로드는 JSON 파서보다 먼저 붙인다(.json 파일을 application/json 으로 보내도 스트림이 그대로 남게).
  router.use(datasetUploadsRouter(services.datasets));
  router.use(authoringBodyPaths, authoringBodyParser());
  router.use(express.json());
  router.use(jsonBodyErrorHandler);
  router.use(researchersRouter(deps.pool));
  router.use(crawlRouter(deps));
  router.use(proceduresRouter(deps.pool));
  router.use(routerRouter(deps));
  router.use(routersRouter(deps.pool));
  router.use(researcherGroupsRouter(deps.pool));
  router.use(planRouter(deps.pool));
  router.use(writersRouter(deps.pool));
  router.use(aiServerRouter(deps.pool, deps.model));
  router.use(runsRouter(deps));
  router.use(huggingfaceRouter(deps.pool, services.hf));
  // /datasets/preview 는 출처 담당이 먼저 가져간다(데이터셋 라우터의 /datasets/:id 계열보다 앞).
  router.use(datasetSourcesRouter(services.datasets));
  router.use(datasetsRouter(services.datasets, services.datasetBuilder));
  router.use(authoringRouter(deps, services.checkRunner));
  router.use(authoringAssistRouter(deps, services.datasets, services.checkRunner));

  // 데이터베이스 상태 + 실행 계측: 추론 큐(소비자 수 · 진행 중 · 대기 · 지연 재투입 · 발행 · 재시도), 조사원 수집 큐(종류별 같은 지표, 없으면 null),
  // 진행 중 실행 수, 이벤트 루프 지연(읽으면 비워진다).
  router.get("/status", async (_request, response) => {
    response.json({ ...(await readDatabaseStatus(deps.pool)), project, queues: deps.model.stats(), collect: deps.collectors?.stats() ?? null, activeRuns: runRegistry.size(), eventLoop: eventLoopSnapshot() });
  });

  // 시험 실행: MCP 도구와 같은 증강 경로 + 증강 전 · 후 최종 답변. writerId 를 주면 그 라이터로 돌려 본다.
  // 기본은 비동기다: 실행 기록(running)을 만들고 바로 202 { runId } 를 돌려주며, 진행은
  //   GET /runs/:id (폴링) 또는 GET /runs/:id/events (SSE) 로 본다.
  // ?wait=1 이면 예전처럼 끝날 때까지 기다려 결과 전체를 돌려준다(스크립트 호환용).
  // mode · plan(숫자 한도만)은 이번 실행에만 적용한다. 저장된 계획 설정은 바꾸지 않는다. 없으면 저장된 설정의 모드다.
  router.post("/augment", async (request, response) => {
    const parsed = z
      .object({ query: z.string().trim().min(1), writerId: z.number().int().optional(), mode: contextModeSchema.optional(), plan: planOverrideSchema.optional(), size: z.enum(contextSizes).optional() })
      .safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    const { runId, done } = await startRun(deps, parsed.data.query, parsed.data.writerId, { mode: parsed.data.mode, override: parsed.data.plan, ...(parsed.data.size ? { size: parsed.data.size } : {}) });

    if (request.query.wait !== "1" && request.query.wait !== "true") {
      return void response.status(202).location(`/api/admin/runs/${runId}`).json({ runId, status: "running" });
    }
    const { result, plan, answers, error } = await done;
    if (error) return void response.status(502).json({ error, runId });
    response.json({ ...result, plan, answers, runId });
  });

  return router;
}
