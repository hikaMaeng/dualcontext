// 기존 라우팅 평가 세트(test/20261115/route-eval-set.json 형식)를 한 조사원의 점검 질의로 바꾼다(순수).
// 원본 채점(route-eval-score.mjs)과 같은 규칙: 주제는 조사원 이름 조각 목록이고, 조각 하나라도 이름에 들어 있으면 그 주제의 조사원이다.
import type { RoutingQueryImportRequest } from "dualcontext_domain/common";

/** 평가 세트 항목. topics: 주제마다 조사원 이름 조각들(빈 배열이면 무관 질의), allowed: 골라도 감점하지 않는 조사원 이름 조각. */
export type RouteEvalEntry = { set: string; query: string; topics: string[][]; allowed: string[]; id?: number };

/**
 * target 이 있으면: 그 조사원이 주제에 걸리면 select, allowed 에만 걸리면 건너뜀(중립), 아니면 avoid. expectedOthers 는 주제에 걸리는 다른 조사원.
 * target 이 null(공통 세트)이면: 무관 질의(주제 없음)만 avoid 로 넣는다.
 * 목적: calibration 세트는 조정용(tune), 그 밖(heldout · real)은 확인용(verify).
 */
export function fromRouteEvalSet(entries: RouteEvalEntry[], target: { id: number; name: string } | null, researchers: { id: number; name: string }[]): Pick<RoutingQueryImportRequest, "items">["items"] {
  const matches = (fragments: string[], name: string) => fragments.some((fragment) => fragment !== "" && name.includes(fragment));
  const items: Pick<RoutingQueryImportRequest, "items">["items"] = [];
  for (const entry of entries) {
    const purpose = entry.set === "calibration" ? "tune" : "verify";
    if (target === null) {
      if (entry.topics.length === 0) items.push({ text: entry.query, expect: "avoid", purpose });
      continue;
    }
    const expectedOthers = researchers.filter((researcher) => researcher.id !== target.id && entry.topics.some((topic) => matches(topic, researcher.name))).map((researcher) => researcher.id);
    if (entry.topics.some((topic) => matches(topic, target.name))) items.push({ text: entry.query, expect: "select", purpose, expectedOthers });
    else if (!matches(entry.allowed, target.name)) items.push({ text: entry.query, expect: "avoid", purpose, expectedOthers });
  }
  return items;
}
