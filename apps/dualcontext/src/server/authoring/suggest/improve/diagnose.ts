// 개선 진단(순수): 점검 결과에서 **조정용(tune) 질의만** 골라 진단(점수 미달 · 마진/topK · LLM 거절 · 오선택 · 자료 0)으로 나눈다.
// 확인용(verify) 질의는 여기서 걸러져 제안 프롬프트에 들어가지 않는다(설계: 개선 제안은 조정용만 본다).
import type { ImprovementDiagnosis, RoutingCheckResult, RoutingCheckRow } from "dualcontext_domain/common";

export type Diagnosed = { diagnosis: ImprovementDiagnosis; row: RoutingCheckRow; index: number };

/** 행 하나의 진단. 맞았고 자료도 왔거나, 진단할 근거가 없으면(not-candidate · individual-router 탈락 등 구조 문제) null. */
export function diagnoseRow(row: RoutingCheckRow): ImprovementDiagnosis | null {
  const { funnel } = row;
  if (row.query.expect === "select" && row.selected && funnel.collect !== null && funnel.collect.materials === 0) return "no-material";
  if (row.correct) return null;
  if (row.query.expect === "avoid") return row.selected ? "false-select" : null;
  if (funnel.embedding && !funnel.embedding.passed) {
    if (funnel.embedding.reason === "below-min-score") return "below-min-score";
    if (funnel.embedding.reason === "margin" || funnel.embedding.reason === "top-k") return "margin-or-topk";
    return null;
  }
  if (funnel.llm && funnel.llm.selected < funnel.llm.runs) return "llm-rejected";
  return null;
}

/** 조정용 행만 진단한다. index 는 result.rows 안의 위치(근거 ref 에 쓴다). */
export function diagnoseTune(result: RoutingCheckResult): Diagnosed[] {
  const found: Diagnosed[] = [];
  result.rows.forEach((row, index) => {
    if (row.query.purpose !== "tune") return;
    const diagnosis = diagnoseRow(row);
    if (diagnosis) found.push({ diagnosis, row, index });
  });
  return found;
}
