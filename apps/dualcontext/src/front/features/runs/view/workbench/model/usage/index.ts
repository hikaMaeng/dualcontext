import type { RunUsage, UsageEntry } from "dualcontext_domain/common";
import { runNodeKey } from "dualcontext_domain/common";

/**
 * 장부의 노드 키가 그래프의 어느 노드에 속하는가. 중복 정리(dedupe:<라운드>:…)는 그래프에 노드가 없어 그 후보를 낸 쪽에 싣는다:
 * 처음 계획이면 질의 분해, 보강 라운드면 그것을 요구한 평가. 그 밖의 키는 그래프 노드 id 와 같다(query 포함).
 */
export function graphNodeKey(node: string): string {
  const dedupe = /^dedupe:(\d+):/.exec(node);
  if (!dedupe) return node;
  const round = Number(dedupe[1]);
  return round === 0 ? runNodeKey.analyze : runNodeKey.evaluate(round - 1);
}

export const entriesOf = (usage: RunUsage | null | undefined, nodeId: string): UsageEntry[] => (usage?.entries ?? []).filter((entry) => graphNodeKey(entry.node) === nodeId);
