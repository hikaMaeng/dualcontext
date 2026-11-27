// 초안 → 라우팅 후보(담당 E). 저장하지 않은 조사원 초안을 Researcher 로 바꾸고, 라우팅 임베딩을 **메모리에서만** 계산한다.
// 조사원 행의 embedding · embedding_key 캐시를 읽기만 하고 쓰지 않는다(R1 인수 기준: 저장 값 · 임베딩 캐시 불변).
import type { Researcher, ResearcherDraft } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";

/** 새 초안(id null)에 붙이는 임시 id. 실제 조사원 id(양수)와 겹치지 않는다. */
export const draftResearcherId = -1;

/** 초안을 후보 목록용 Researcher 로. id 가 없으면 draftResearcherId. procedureIds 는 저장된 조사원의 것을 쓰고 새 초안은 빈 배열. */
export function draftToResearcher(draft: ResearcherDraft, saved: Researcher | undefined): Researcher {
  throw new Error("not implemented: authoring/draft/draftToResearcher");
}

/** 저장된 조사원 목록에서 초안을 끼우거나 바꾼 목록(초안 id 와 같은 조사원을 대체, 새 초안은 뒤에 더한다). */
export function withDraft(researchers: Researcher[], draft: ResearcherDraft): Researcher[] {
  throw new Error("not implemented: authoring/draft/withDraft");
}

/**
 * 라우팅 임베딩: 저장된 조사원은 캐시(embedding_key 가 맞으면)를 읽고, 초안 · 글이 바뀐 조사원은 계산만 한다(DB 에 쓰지 않는다).
 * routing/index.ts 의 SelectorOptions 에 넘길 vectorsOf 대체로 쓴다. 텍스트 규칙은 routing 과 같아야 결과가 실제 라우팅과 일치한다.
 */
export function createDraftVectors(deps: Deps): (researchers: Researcher[], textOf: (researcher: Researcher) => string) => Promise<number[][]> {
  throw new Error("not implemented: authoring/draft/createDraftVectors");
}
