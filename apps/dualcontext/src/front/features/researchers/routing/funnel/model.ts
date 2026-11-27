// 깔때기 표의 순수 로직: 행 거르기, 단계별 글, 비율 글, 진행률.
import type { RoutingCheck, RoutingCheckRow, RoutingFunnel } from "dualcontext_domain/common";

export type RowFilter = "all" | "wrong" | "split" | "tune" | "verify";

/** 표에 보일 행. wrong = 기대와 다름, split = LLM 반복 판정이 갈림. */
export function filterRows(rows: RoutingCheckRow[], filter: RowFilter): RoutingCheckRow[] {
  switch (filter) {
    case "wrong":
      return rows.filter((row) => !row.correct);
    case "split":
      return rows.filter((row) => row.funnel.llm?.split === true);
    case "tune":
    case "verify":
      return rows.filter((row) => row.query.purpose === filter);
    default:
      return rows;
  }
}

/** 점수(소수 셋째 자리). 없으면 "-". */
export function formatScore(score: number | null | undefined): string {
  return score === null || score === undefined ? "-" : score.toFixed(3);
}

/** 비율(0..1) → 백분율 글(소수 첫째 자리). null → "-". */
export function formatRate(rate: number | null): string {
  return rate === null ? "-" : `${Math.round(rate * 1000) / 10}%`;
}

/** 임베딩 단계 수치 글: 점수 · 순위 / 기준값 · 마진 · topK. */
export function embeddingFigures(embedding: NonNullable<RoutingFunnel["embedding"]>): string {
  const rank = embedding.rank === null ? "-" : `#${embedding.rank}`;
  return `${formatScore(embedding.score)} ${rank} / ${embedding.minScore} · ${embedding.margin} · ${embedding.topK}`;
}

/** 1위와의 격차(마진 탈락을 읽기 쉽게). 점수가 없으면 null. */
export function gapToTop(embedding: NonNullable<RoutingFunnel["embedding"]>): number | null {
  if (embedding.score === null || embedding.topScore === null) return null;
  return Math.round((embedding.topScore - embedding.score) * 10000) / 10000;
}

/** LLM 단계: 선택 횟수 / 반복 수. */
export function llmFigures(llm: NonNullable<RoutingFunnel["llm"]>): string {
  return `${llm.selected}/${llm.runs}`;
}

/** 수집 단계: 자료 수와 최고 점수. */
export function collectFigures(collect: NonNullable<RoutingFunnel["collect"]>): string {
  return `${collect.materials} · ${formatScore(collect.topScore)}`;
}

/** 진행률(0..100 정수). total 이 0 이면 0. */
export function progressPercent(check: Pick<RoutingCheck, "progress">): number {
  const { done, total } = check.progress;
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
}

/** 행 키(같은 글이 다른 목적으로 두 번 들어갈 수 있다). */
export function rowKey(row: RoutingCheckRow, index: number): string {
  return `${row.query.id ?? "q"}-${index}`;
}
