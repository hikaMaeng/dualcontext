// 점검 기록의 설정 스냅샷과 「오래됨」 판정 키.
import { createHash } from "node:crypto";
import type { Researcher, ResearcherDraft, RoutingCheckSnapshot, RoutingCheckStage, SplitConfig, StageConfig } from "dualcontext_domain/common";
import type { CheckPlan, CheckQuery } from "../evaluate/index.js";

/**
 * 라우팅에 영향을 주는 설정의 해시: 대상(초안)의 라우팅 글 · 소속 · 개별 라우터 · R4 프로필, 갈래의 단계(프롬프트 포함),
 * 비교한 조사원들의 같은 항목, 임베딩 · 채팅 모델, 질의 분해 설정(split). 수집 설정(type · config)은 넣지 않는다(라우팅 판정을 바꾸지 않는다).
 */
export function fingerprintOf(input: { draft: Pick<ResearcherDraft, "name" | "description" | "keywords" | "enabled" | "groupId" | "router" | "routing">; stage: StageConfig; compared: Researcher[]; embeddingModel: string; chatModel: string; split: SplitConfig }): string {
  const routingOf = (value: Pick<Researcher, "name" | "description" | "keywords" | "router" | "routing">) => [value.name, value.description, value.keywords, value.router ?? null, value.routing ?? null];
  const body = {
    draft: [...routingOf(input.draft), input.draft.enabled, input.draft.groupId],
    stage: input.stage,
    compared: [...input.compared].sort((a, b) => a.id - b.id).map((researcher) => [researcher.id, ...routingOf(researcher)]),
    models: [input.embeddingModel, input.chatModel],
    split: input.split
  };
  return createHash("sha1").update(JSON.stringify(body)).digest("hex");
}

/** 저장된 조사원을 초안 모양으로(지금 설정의 fingerprint · rerun 에 쓴다). */
export function researcherAsDraft(researcher: Researcher): ResearcherDraft {
  return {
    id: researcher.id,
    name: researcher.name,
    description: researcher.description,
    keywords: researcher.keywords,
    type: researcher.type,
    config: researcher.config,
    groupId: researcher.groupId,
    enabled: researcher.enabled,
    router: researcher.router ?? null,
    routing: researcher.routing ?? null
  };
}

export function snapshotOf(plan: CheckPlan, input: { queries: CheckQuery[]; stages: RoutingCheckStage[]; repeats: number; split: SplitConfig; embeddingModel: string; chatModel: string; groupName: string }): RoutingCheckSnapshot {
  return {
    draft: plan.draft,
    group: { id: plan.lane.groupId, name: input.groupName },
    router: { id: plan.routerId, name: plan.lane.router, stage: plan.lane.stage },
    embeddingModel: input.embeddingModel,
    chatModel: input.chatModel,
    stages: input.stages,
    repeats: input.repeats,
    queries: input.queries,
    compared: plan.compared.map((researcher) => researcher.name),
    split: input.split,
    fingerprint: fingerprintOf({ draft: plan.draft, stage: plan.lane.stage, compared: plan.compared, embeddingModel: input.embeddingModel, chatModel: input.chatModel, split: input.split })
  };
}
