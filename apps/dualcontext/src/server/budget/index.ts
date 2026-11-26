import type { BudgetLimits, ContextSize, FitReport, RunBudgetRecord } from "dualcontext_domain/common";

/** 기록하는 맞춤 보고의 상한. 넘으면 세기만 한다. */
export const maxFits = 300;

/**
 * 실행 하나의 컨텍스트 예산 기록.
 * - 키: 상한 = 노드 키, 보고 = 도착 순서. 범위 · 수명: 실행 하나(startRun 이 만들어 Deps 에 싣는다).
 * - 상한: 상한 표는 노드 수(플래너의 maxItems 가 묶는다), 보고는 maxFits 개. 비우는 쪽: 실행이 끝나 참조가 사라지면 함께.
 * limits 가 null 이면 상한을 정하지 않는 실행이다(크기 인자의 최종 맞춤은 여전히 한다).
 */
export type RunBudget = {
  limits: BudgetLimits | null;
  size: ContextSize | null;
  cap(node: string, tokens: number): void;
  capOf(node: string): number | undefined;
  record(report: FitReport): void;
  /** 최종 맞춤 전의 컨텍스트(줄였을 때만 남긴다). */
  original(text: string): void;
  snapshot(): RunBudgetRecord;
};

export function createBudget(limits: BudgetLimits | null, size: ContextSize | null): RunBudget {
  const caps: Record<string, number> = {};
  const fits: FitReport[] = [];
  let dropped = 0;
  let original: string | undefined;
  return {
    limits,
    size,
    cap: (node, tokens) => void (caps[node] = tokens),
    capOf: (node) => caps[node],
    record: (report) => void (fits.length < maxFits ? fits.push(report) : (dropped += 1)),
    original: (text) => void (original = text),
    snapshot: () => ({ limits, size, caps: { ...caps }, fits: [...fits], droppedFits: dropped, ...(original !== undefined ? { original } : {}) })
  };
}
