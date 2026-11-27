import type { SemanticOptions } from "../types/index.js";

/** 의미 청킹 출발값(측정값 아님). 분위수 95 = 이웃 거리 상위 5% 에서 나눈다. */
export const defaultSemanticOptions: SemanticOptions = { breakpointPercentile: 95, windowSentences: 1 };

/** 분위수 · 창 크기의 허용 범위(서버 스키마 · 화면 입력과 같다). */
export const semanticLimits = { percentile: { min: 50, max: 99 }, window: { min: 0, max: 3 } } as const;

/** 문서 하나의 문장 단위 상한 출발값: 넘으면 임베딩하지 않고 recursive 로 처리한다(메모리 · 호출 상한). */
export const defaultMaxUnits = 4_000;

/** 임베딩 요청 하나에 보내는 글 수 출발값. */
export const defaultEmbedBatch = 32;

/** 의미 청킹 설정의 문제(영문 개발자 메시지) 또는 null. */
export function semanticOptionsProblem(options: SemanticOptions): string | null {
  const { percentile, window } = semanticLimits;
  if (!Number.isInteger(options.breakpointPercentile) || options.breakpointPercentile < percentile.min || options.breakpointPercentile > percentile.max) {
    return `semantic.breakpointPercentile must be an integer from ${percentile.min} to ${percentile.max}`;
  }
  if (!Number.isInteger(options.windowSentences) || options.windowSentences < window.min || options.windowSentences > window.max) {
    return `semantic.windowSentences must be an integer from ${window.min} to ${window.max}`;
  }
  return null;
}
