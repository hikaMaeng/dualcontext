import { addTally, emptyTally, type AugmentPair, type MaterialUsage, type RouteUsage, type RunUsage, type TextSize, type UsageEntry, type UsageRequest } from "dualcontext_domain/common";
import { tokenCounter } from "../counter/index.js";

/** 장부에 적을 요청 하나. 순번과 시각은 장부가 붙인다. */
export type UsageRecord = Omit<UsageRequest, "seq" | "at">;

/** 장부 하나가 담는 요청 기록의 상한(합계에는 상한이 없다). */
export const maxRequests = 2000;

/**
 * 실행 하나의 토큰 장부.
 * - 키: 항목 = (node, stage, kind, server, model, researcher, router), 요청 = 순번, 자료 = (node, researcher), 판정 = (node, router), 컨텍스트 = node.
 * - 범위 · 수명: 실행 하나(startRun) 또는 라우팅 미리보기 요청 하나.
 * - 상한: 항목은 노드 수 × 단계 수 × 조사원 수(플래너의 maxItems 가 묶는다), 요청 기록은 maxRequests 개(넘으면 세기만 한다).
 * - 비우는 쪽: close() 뒤의 기록은 버린다(실행이 끝난 뒤 끝난 공유 작업). 장부 자체는 참조가 사라지면 함께 사라진다.
 */
export type Ledger = {
  record(entry: UsageRecord): void;
  /** 노드의 자료를 통째로 바꾼다(다시 만든 아이템은 마지막 시도만 남는다). 같은 조사원의 쌍들은 같은 자료를 가지므로 한 번만 센다. */
  materials(node: string, pairs: AugmentPair[]): void;
  /** 조사원 라우터 한 갈래의 판정 결과. 같은 (node, router) 는 마지막 것만 남는다. */
  route(entry: RouteUsage): void;
  context(node: string, text: string): void;
  final(text: string): void;
  snapshot(): RunUsage;
  close(): void;
};

export function createLedger(onChange: () => void = () => undefined): Ledger {
  const counter = tokenCounter();
  const entries = new Map<string, UsageEntry>();
  const requests: UsageRequest[] = [];
  let seq = 0;
  const materials = new Map<string, MaterialUsage[]>();
  const contexts = new Map<string, TextSize>();
  const routes = new Map<string, RouteUsage>();
  let final: TextSize | null = null;
  let closed = false;
  const size = (text: string): TextSize => ({ tokens: counter.count(text), chars: text.length });
  const changed = (apply: () => void) => {
    if (closed) return;
    apply();
    onChange();
  };
  return {
    record: (request) =>
      changed(() => {
        const { node, stage, kind, server, model, researcher, router } = request;
        const key = JSON.stringify([node, stage, kind, server, model, researcher ?? null, router ?? null]);
        let entry = entries.get(key);
        if (!entry) entries.set(key, (entry = { node, stage, kind, server, model, ...(researcher !== undefined ? { researcher } : {}), ...(router !== undefined ? { router } : {}), ...emptyTally() }));
        addTally(entry, {
          calls: 1,
          failed: request.ok ? 0 : 1,
          measured: request.source === "server" ? 1 : 0,
          input: request.input,
          output: request.output,
          reasoning: request.reasoning,
          estimatedInput: request.estimatedInput,
          estimatedOutput: request.estimatedOutput,
          ms: request.ms
        });
        seq += 1;
        if (requests.length < maxRequests) requests.push({ ...request, seq, at: new Date().toISOString() });
      }),
    materials: (node, pairs) =>
      changed(() => {
        const first = new Map(pairs.filter((pair) => pair.materials.length > 0).map((pair) => [pair.researcher, pair.materials]));
        materials.set(
          node,
          [...first].map(([researcher, found]) => ({ node, researcher, count: found.length, ...size(found.map((material) => `${material.title}\n${material.text}`).join("\n")) }))
        );
      }),
    route: (entry) => changed(() => void routes.set(JSON.stringify([entry.node, entry.router]), { ...entry })),
    context: (node, text) => changed(() => void contexts.set(node, size(text))),
    final: (text) => changed(() => void (final = size(text))),
    snapshot: () => ({
      tokenizer: counter.name,
      entries: [...entries.values()].map((entry) => ({ ...entry })),
      requests: [...requests],
      droppedRequests: seq - requests.length,
      materials: [...materials.values()].flat(),
      routes: [...routes.values()].map((entry) => ({ ...entry })),
      contexts: Object.fromEntries(contexts),
      context: final
    }),
    close() {
      closed = true;
    }
  };
}
