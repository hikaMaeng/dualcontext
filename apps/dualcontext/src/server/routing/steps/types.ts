import type { RouterStep } from "dualcontext_domain/common";
import type { ScoredId } from "dualcontext_domain/server";

/** 임베딩 단계의 후보 글 모드(R4). 생략 · "combined" = 이름 + 설명 + 키워드(기존). */
export type EmbeddingText = NonNullable<Extract<RouterStep, { type: "embedding" }>["text"]>;

/** 단계가 쓰는 바깥 세계. 후보 종류(조사원, 프로시저)마다 파이프라인 호출자가 채운다. */
export type StepEnv<T extends { id: number }> = {
  query: string;
  /** 질의 임베딩. 한 번 계산하고 이후 단계는 같은 값을 받는다. */
  embedQuery: () => Promise<number[]>;
  /** 후보 글의 임베딩(DB 에 캐시). text 는 R4 글 모드이고, 모드를 모르는 후보 종류(프로시저)는 무시한다. */
  vectorsOf: (items: T[], text?: EmbeddingText) => Promise<number[][]>;
  /** R4 예시 질의 벡터: 후보마다 벡터 목록(예시가 없으면 빈 목록). 없는 후보 종류는 examples 옵션을 무시한다. */
  examplesOf?: (items: T[]) => Promise<number[][][]>;
  chat: (prompt: string) => Promise<string>;
  /** LLM 후보 목록에 한 줄로 보일 글. score 가 있으면 앞 임베딩 단계의 유사도다. scope(R4)는 범위 · 제외 조건을 붙일지. */
  line: (item: T, score?: number, options?: { scope?: boolean }) => string;
  keywordTopK: (items: T[], topK: number) => T[];
  /** 앞 임베딩 단계가 매긴 점수(후보 id → 코사인). */
  scores: Map<number, number>;
};

/** 단계 하나의 결과: 남긴 후보(단계가 정한 순서), 임베딩 단계가 매긴 점수, 메모. */
export type StepResult<T> = { items: T[]; scores?: ScoredId[]; note?: string };
