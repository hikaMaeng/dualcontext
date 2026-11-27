// 점검 지표(순수). 비율의 분모는 해당 질의 수이고 분모가 0 이면 null.
import type { RoutingCheckMetrics, RoutingCheckResult, RoutingCheckRow, RunUsage } from "dualcontext_domain/common";

const rate = (rows: RoutingCheckRow[], hit: (row: RoutingCheckRow) => boolean): number | null => (rows.length === 0 ? null : rows.filter(hit).length / rows.length);

/**
 * 지표 하나. baseline 은 같은 순서 · 같은 질의의 저장된 상태 판정이다(있으면 빼앗기 검사).
 * - positiveSelectRate: 선택돼야 하는(expect select) 질의 중 선택된 비율.
 * - neighborFalseRate: 이웃 질의(kind neighbor) 중 선택된 비율.
 * - unrelatedFalseRate: 이웃이 아닌 「선택되면 안 되는」(expect avoid) 질의 중 선택된 비율(무관 · 가져온 · 로그 · 직접 질의의 avoid).
 * - materialReachRate: 선택되고 수집 단계를 돈 질의 중 자료가 1개 이상인 비율.
 * - stolen: 저장된 상태에서 선택된 다른 조사원이 초안 뒤에 빠진 (질의, 조사원).
 * - generatedOnly: 선택돼야 하는 질의가 있고 모두 생성 질의(kind positive)다.
 * 판정 불가(undecided) 행은 모든 분모에서 빠지고(queries 도 판정한 수), 뺀 수는 undecided 에 남는다. 빼앗기도 양쪽 모두 판정한 질의만 본다.
 */
export function checkMetrics(all: RoutingCheckRow[], baselineAll: RoutingCheckRow[] | null): RoutingCheckMetrics {
  const keep = all.map((row, index) => !row.undecided && !baselineAll?.[index]?.undecided);
  const rows = all.filter((_row, index) => keep[index]);
  const baseline = baselineAll && baselineAll.filter((_row, index) => keep[index]);
  const undecided = all.filter((row) => row.undecided).length;
  const select = rows.filter((row) => row.query.expect === "select");
  const collected = rows.filter((row) => row.selected && row.funnel.collect !== null);
  const stolen: RoutingCheckMetrics["stolen"] = [];
  if (baseline) {
    rows.forEach((row, index) => {
      for (const name of baseline[index]?.selectedOthers ?? []) if (!row.selectedOthers.includes(name)) stolen.push({ query: row.query.text, from: name });
    });
  }
  return {
    queries: rows.length,
    positiveSelectRate: rate(select, (row) => row.selected),
    neighborFalseRate: rate(rows.filter((row) => row.query.kind === "neighbor"), (row) => row.selected),
    unrelatedFalseRate: rate(rows.filter((row) => row.query.expect === "avoid" && row.query.kind !== "neighbor"), (row) => row.selected),
    materialReachRate: rate(collected, (row) => (row.funnel.collect?.materials ?? 0) > 0),
    stolen,
    generatedOnly: select.length > 0 && select.every((row) => row.query.kind === "positive"),
    ...(undecided > 0 ? { undecided } : {})
  };
}

/** 전체 · 조정용 · 확인용 지표와(baseline 이 있으면) 저장된 상태의 같은 지표. 행과 기준 행은 같은 순서다. 판정 불가 행이 있으면 undecided, 장부가 있으면 usage. */
export function checkResult(rows: RoutingCheckRow[], baseline: RoutingCheckRow[] | null, usage?: RunUsage): RoutingCheckResult {
  const split = (source: RoutingCheckRow[], reference: RoutingCheckRow[] | null) => {
    const pick = (purpose: "tune" | "verify") => {
      const indexes = source.map((row, index) => (row.query.purpose === purpose ? index : -1)).filter((index) => index >= 0);
      return checkMetrics(indexes.map((index) => source[index]), reference && indexes.map((index) => reference[index]));
    };
    return { all: checkMetrics(source, reference), tune: pick("tune"), verify: pick("verify") };
  };
  const undecided = rows.find((row) => row.undecided)?.undecided;
  return { rows, metrics: split(rows, baseline), baseline: baseline ? split(baseline, null) : null, ...(undecided ? { undecided } : {}), ...(usage ? { usage } : {}) };
}
