import express from "express";
import { z } from "zod";
import type { Researcher, ResearcherDraft, RouterConfig, RouterPreviewDraftResponse } from "dualcontext_domain/common";
import { selectForQuery, type Selection } from "dualcontext_domain/server";
import type { Deps } from "../../augment/index.js";
import { createDraftVectors, draftResearcherId, draftSchema, withDraft } from "../../authoring/draft/index.js";
import { excludeUnready } from "../../datasets/model/index.js";
import { researcherLanes } from "../../routing/lanes/index.js";
import type { Routing } from "../../routing/groups/index.js";
import { defaultResearcherStage, defaultRouterConfig, readRouterConfig, routerConfigSchema, writeRouterConfig } from "../../routing/config/index.js";
import { stageSchema } from "../../routing/config/schema.js";
import { readRouting } from "../../routing/groups/index.js";
import { individualPrompt, procedurePrompt, researcherPrompt, splitPrompt } from "../../routing/config/prompts.js";
import { createSelectors } from "../../routing/index.js";
import { createLedger } from "../../tokens/ledger/index.js";
import { withUsage } from "../../tokens/scope/index.js";
import { listProceduresOf } from "../procedures/index.js";
import { listResearchers } from "../researchers/index.js";
import { laneCandidates } from "./candidates.js";

/**
 * 라우터 공통 설정: 질의 분해 방법과 2단계(프로시저)의 라우팅 단계 파이프라인. 1단계(조사원 선택) 파이프라인은 라우터 인스턴스(/routers)가
 * 가지며 조사원 그룹(/researcher-groups)에 할당된다.
 * POST /router/preview 는 질의 하나의 라우팅만 돌려 본다(자료 수집과 라이터는 부르지 않는다).
 * 저장하지 않은 설정(config)과 저장하지 않은 라우터 단계(routers: id 와 stage 의 목록)를 함께 보내면 그것으로 돌린다: 저장 전에 효과를 보거나 설정을 비교 측정할 때 쓴다.
 * procedures 를 false 로 보내면 2단계(프로시저 선택)는 돌리지 않는다.
 * draft(저장하지 않은 조사원 초안)를 주면 그 초안을 후보에 넣고 응답에 갈래별 후보 점수 · 탈락 이유(candidates)를 더한다. 초안 벡터는 메모리에서만 계산한다.
 * routingOverrides 는 R4 비교 측정용으로 저장된 조사원의 routing 프로필만 이번 요청에서 바꾼다(test/20261127/r4-compare.mjs).
 */
export function routerRouter(deps: Deps) {
  const { pool } = deps;
  const router = express.Router();

  /** 초안 미리보기의 후보 풀이: 질의마다 후보가 있는 갈래(그룹 · 개별)의 점수 · 탈락 이유. */
  function draftCandidates(asked: { asked: string; selection: Selection<Researcher> }[], researchers: Researcher[], draftId: number, routing: Routing): RouterPreviewDraftResponse["candidates"] {
    const lanes = researcherLanes(routing, researchers);
    return asked.flatMap((entry) => [...lanes.groups, ...lanes.individual].filter((lane) => lane.candidates.length > 0).map((lane) => ({ asked: entry.asked, group: lane.name, items: laneCandidates(lane, entry.selection, draftId) })));
  }

  router.get("/router", async (_request, response) => {
    response.json(await readRouterConfig(pool));
  });

  // 새 LLM 단계를 만들 때 채울 기본 프롬프트와, 처음 상태(기본 설정).
  router.get("/router/defaults", (_request, response) => {
    response.json({ config: defaultRouterConfig(), stage: defaultResearcherStage(), prompts: { researcher: researcherPrompt, procedure: procedurePrompt, split: splitPrompt, individual: individualPrompt } });
  });

  router.put("/router", async (request, response) => {
    const parsed = routerConfigSchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    await writeRouterConfig(pool, parsed.data as RouterConfig);
    response.json(await readRouterConfig(pool));
  });

  router.post("/router/preview", async (request, response) => {
    const parsed = z
      .object({
        query: z.string().trim().min(1),
        config: routerConfigSchema.optional(),
        routers: z.array(z.object({ id: z.number().int(), stage: stageSchema })).default([]),
        procedures: z.boolean().default(true),
        // 저장하지 않은 조사원 초안: 저장된 같은 id 의 조사원 대신(또는 새로) 후보에 넣는다. 벡터는 메모리에서만 계산한다.
        draft: draftSchema.optional(),
        // R4 비교 측정용: 저장된 조사원들의 라우팅 프로필(routing)만 이번 요청에서 덮어쓴다(저장하지 않는다).
        routingOverrides: z.array(z.object({ id: z.number().int(), routing: draftSchema.shape.routing.unwrap().unwrap() })).default([])
      })
      .safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    const config = (parsed.data.config as RouterConfig | undefined) ?? (await readRouterConfig(pool));
    const unsaved = new Map(parsed.data.routers.map((entry) => [entry.id, entry.stage]));
    const routing = async () => {
      const saved = await readRouting(pool);
      return { ...saved, routers: saved.routers.map((entry) => (unsaved.has(entry.id) ? { ...entry, stage: unsaved.get(entry.id)! } : entry)) };
    };
    const draft = parsed.data.draft as ResearcherDraft | undefined;
    const selectors = createSelectors(deps.pool, deps.model, { config: async () => config, routing, ...(draft ? { researcherVectors: createDraftVectors(deps) } : {}) });
    const started = Date.now();
    // 미리보기 한 번의 토큰 장부(저장하지 않고 응답에 싣는다).
    const ledger = createLedger();
    try {
      const overrides = new Map(parsed.data.routingOverrides.map((entry) => [entry.id, entry.routing]));
      const listed = (await listResearchers(pool)).map((researcher) => (overrides.has(researcher.id) ? { ...researcher, routing: overrides.get(researcher.id) } : researcher));
      // 라우팅 후보는 실제 증강 경로와 같은 규칙으로 거른다(데이터셋 준비 안 된 조사원 제외).
      const researchers = await excludeUnready(pool, draft ? withDraft(listed, draft) : listed);
      const picked = await withUsage({ ledger, stage: "researcher-routing" }, () => selectForQuery(parsed.data.query, researchers, selectors));
      const researcherMs = Date.now() - started;
      const procedures = [];
      for (const researcher of parsed.data.procedures ? picked.merged.selected : []) {
        const linked = await listProceduresOf(pool, researcher.id);
        const selection = await withUsage({ ledger, stage: "procedure-routing", researcher: researcher.name }, () => selectors.selectProcedures(parsed.data.query, researcher, linked));
        procedures.push({ researcher: researcher.name, mode: selection.mode, selected: selection.selected.map((procedure) => procedure.name), steps: selection.steps ?? [] });
      }
      response.json({
        parts: picked.parts,
        mode: picked.merged.mode,
        selected: picked.merged.selected.map((researcher) => researcher.name),
        asked: picked.asked.map((entry) => ({ asked: entry.asked, mode: entry.selection.mode, selected: entry.selection.selected.map((researcher) => researcher.name), steps: entry.selection.steps ?? [], groups: entry.selection.groups ?? [], individual: entry.selection.individual ?? [] })),
        scores: (picked.merged.scores ?? []).map((entry) => ({ name: researchers.find((researcher) => researcher.id === entry.id)?.name ?? String(entry.id), score: Number(entry.score.toFixed(4)), selected: entry.selected })),
        procedures,
        // 초안을 줬을 때: 질의 · 하위 질문별, 갈래별 후보 점수 · 순위 · 탈락 이유(RouterPreviewDraftResponse).
        ...(draft ? { candidates: draftCandidates(picked.asked, researchers, draft.id ?? draftResearcherId, await routing()) } : {}),
        researcherMs,
        usage: ledger.snapshot(),
        ms: Date.now() - started
      });
    } catch (error) {
      response.status(502).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  return router;
}
