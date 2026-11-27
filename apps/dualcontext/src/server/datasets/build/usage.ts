// 빌드 사용량 합치기(담당 D). 재개한 실행은 장부를 새로 만들므로, 시작 때 DB 에 있던 사용량(앞 실행들)과 이번 장부를 합쳐 저장한다.
import { addTally, type RunUsage, type UsageEntry } from "dualcontext_domain/common";
import { maxRequests } from "../../tokens/ledger/index.js";

const entryKey = (entry: UsageEntry) => JSON.stringify([entry.node, entry.stage, entry.kind, entry.server, entry.model, entry.researcher ?? null, entry.router ?? null]);

/** 앞 사용량(없으면 null)에 이번 사용량을 더한다. 항목은 같은 꼬리표끼리 합치고, 요청 기록은 장부와 같은 상한까지 잇고 넘친 것은 droppedRequests 로 센다. */
export function mergeUsage(previous: RunUsage | null, next: RunUsage): RunUsage {
  if (!previous) return next;
  const entries = new Map<string, UsageEntry>(previous.entries.map((entry) => [entryKey(entry), { ...entry }]));
  for (const entry of next.entries) {
    const found = entries.get(entryKey(entry));
    if (found) addTally(found, entry);
    else entries.set(entryKey(entry), { ...entry });
  }
  const requests = [...previous.requests, ...next.requests];
  const kept = requests.slice(0, maxRequests);
  return {
    tokenizer: next.tokenizer,
    entries: [...entries.values()],
    requests: kept,
    droppedRequests: previous.droppedRequests + next.droppedRequests + (requests.length - kept.length),
    materials: [...previous.materials, ...next.materials],
    routes: [...(previous.routes ?? []), ...(next.routes ?? [])],
    contexts: { ...previous.contexts, ...next.contexts },
    context: next.context ?? previous.context
  };
}
