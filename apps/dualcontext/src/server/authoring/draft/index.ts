// 초안 → 라우팅 후보(담당 E). 저장하지 않은 조사원 초안을 Researcher 로 바꾸고, 라우팅 임베딩을 **메모리에서만** 계산한다.
// 조사원 행의 embedding · embedding_key 캐시를 읽기만 하고 쓰지 않는다(R1 인수 기준: 저장 값 · 임베딩 캐시 불변).
import type pg from "pg";
import type { Researcher, ResearcherDraft } from "dualcontext_domain/common";
import { listResearchers } from "../../admin/researchers/index.js";
import type { Deps } from "../../augment/index.js";
import { excludeUnready } from "../../datasets/model/index.js";
import { createTextVectorCache, embeddingKey } from "../../routing/vectors/index.js";

export { draftSchema } from "./schema.js";

/**
 * 라우팅 후보가 되는 저장된 조사원: 증강 경로(augment/base)와 같은 규칙(데이터셋 준비 안 된 조사원 제외).
 * 작성 지원의 이웃 · 정적 검사 · 질의 생성이 후보 범위로 쓴다. 초안 자신은 거르지 않는다(호출자가 withDraft 로 끼운다).
 */
export async function routableResearchers(pool: pg.Pool): Promise<Researcher[]> {
  return excludeUnready(pool, await listResearchers(pool));
}

/** 새 초안(id null)에 붙이는 임시 id. 실제 조사원 id(양수)와 겹치지 않는다. */
export const draftResearcherId = -1;

/**
 * 상태: 초안 · 바뀐 글의 라우팅 벡터. 키 = 임베딩 모델 + 글(embeddingKey), 범위 · 수명 = 프로세스, 상한 = 1024 개(오래 안 쓴 것부터 지움),
 * 비우는 쪽 = routing/vectors 의 캐시. 글을 고칠 때마다 다시 부르는 임베딩 점검이 같은 글을 거듭 계산하지 않게 한다. DB 에는 쓰지 않는다.
 */
const draftVectors = createTextVectorCache(1024);

/** 초안을 후보 목록용 Researcher 로. id 가 없으면 draftResearcherId. procedureIds 는 저장된 조사원의 것을 쓰고 새 초안은 빈 배열. */
export function draftToResearcher(draft: ResearcherDraft, saved: Researcher | undefined): Researcher {
  return {
    id: draft.id ?? draftResearcherId,
    name: draft.name,
    description: draft.description,
    keywords: draft.keywords,
    enabled: draft.enabled,
    type: draft.type,
    config: draft.config,
    procedureIds: saved?.procedureIds ?? [],
    defaultProcedureId: saved?.defaultProcedureId ?? null,
    groupId: draft.groupId,
    router: draft.router,
    routing: draft.routing ?? null
  };
}

/** 저장된 조사원 목록에서 초안을 끼우거나 바꾼 목록(초안 id 와 같은 조사원을 대체, 새 초안은 뒤에 더한다). */
export function withDraft(researchers: Researcher[], draft: ResearcherDraft): Researcher[] {
  const index = draft.id === null ? -1 : researchers.findIndex((researcher) => researcher.id === draft.id);
  if (index < 0) return [...researchers, draftToResearcher(draft, undefined)];
  return researchers.map((researcher, position) => (position === index ? draftToResearcher(draft, researcher) : researcher));
}

/**
 * 라우팅 임베딩: 저장된 조사원은 캐시(embedding_key 가 맞으면)를 읽고, 초안 · 글이 바뀐 조사원은 계산만 한다(DB 에 쓰지 않는다).
 * routing/index.ts 의 SelectorOptions.researcherVectors 로 넘긴다. 텍스트 규칙(textOf)은 routing 이 넘기므로 결과가 실제 라우팅과 일치한다.
 */
export function createDraftVectors(deps: Deps): (researchers: Researcher[], textOf: (researcher: Researcher) => string) => Promise<number[][]> {
  return async (researchers, textOf) => {
    if (researchers.length === 0) return [];
    const modelName = (await deps.model.settings()).embedding.model;
    const texts = researchers.map(textOf);
    const keys = texts.map((text) => embeddingKey(modelName, text));
    const savedIds = researchers.map((researcher) => researcher.id).filter((id) => id > 0);
    const { rows } =
      savedIds.length > 0
        ? await deps.pool.query<{ id: number; embedding: number[] | null; embedding_key: string | null }>(`select id, embedding, embedding_key from researchers where id = any($1)`, [savedIds])
        : { rows: [] };
    const stored = new Map(rows.map((row) => [row.id, row]));
    const cached = researchers.map((researcher, index) => {
      const row = stored.get(researcher.id);
      return row && row.embedding_key === keys[index] && row.embedding ? row.embedding : null;
    });
    const missing = cached.map((vector, index) => (vector === null ? index : -1)).filter((index) => index >= 0);
    const fresh = await draftVectors.vectors(deps.model, missing.map((index) => texts[index]));
    missing.forEach((index, position) => {
      cached[index] = fresh[position];
    });
    return cached as number[][];
  };
}
