import { addTally, emptyTally, type AugmentPair, type MaterialUsage, type RunUsage, type TextSize, type TokenTally, type UsageEntry, type UsageKind, type UsageStage } from "dualcontext_domain/common";
import { tokenCounter } from "../counter/index.js";

export type UsageRecord = { node: string; stage: UsageStage; kind: UsageKind; model: string; researcher?: string; tally: TokenTally };

/**
 * 실행 하나의 토큰 장부.
 * - 키: 항목 = (node, stage, kind, model, researcher), 자료 = (node, researcher), 컨텍스트 = node.
 * - 범위 · 수명: 실행 하나(startRun) 또는 라우팅 미리보기 요청 하나.
 * - 상한: 노드 수 × 단계 수 × 조사원 수(플래너의 maxItems 가 묶는다). 요청 수에는 비례하지 않는다.
 * - 비우는 쪽: close() 뒤의 기록은 버린다(실행이 끝난 뒤 끝난 공유 작업). 장부 자체는 참조가 사라지면 함께 사라진다.
 */
export type Ledger = {
  record(entry: UsageRecord): void;
  /** 노드의 자료를 통째로 바꾼다(다시 만든 아이템은 마지막 시도만 남는다). 같은 조사원의 쌍들은 같은 자료를 가지므로 한 번만 센다. */
  materials(node: string, pairs: AugmentPair[]): void;
  context(node: string, text: string): void;
  final(text: string): void;
  snapshot(): RunUsage;
  close(): void;
};

export function createLedger(onChange: () => void = () => undefined): Ledger {
  const counter = tokenCounter();
  const entries = new Map<string, UsageEntry>();
  const materials = new Map<string, MaterialUsage[]>();
  const contexts = new Map<string, TextSize>();
  let final: TextSize | null = null;
  let closed = false;
  const size = (text: string): TextSize => ({ tokens: counter.count(text), chars: text.length });
  const changed = (apply: () => void) => {
    if (closed) return;
    apply();
    onChange();
  };
  return {
    record: ({ tally, ...tags }) =>
      changed(() => {
        const key = JSON.stringify([tags.node, tags.stage, tags.kind, tags.model, tags.researcher ?? null]);
        let entry = entries.get(key);
        if (!entry) entries.set(key, (entry = { ...tags, ...emptyTally() }));
        addTally(entry, tally);
      }),
    materials: (node, pairs) =>
      changed(() => {
        const first = new Map(pairs.filter((pair) => pair.materials.length > 0).map((pair) => [pair.researcher, pair.materials]));
        materials.set(
          node,
          [...first].map(([researcher, found]) => ({ node, researcher, count: found.length, ...size(found.map((material) => `${material.title}\n${material.text}`).join("\n")) }))
        );
      }),
    context: (node, text) => changed(() => void contexts.set(node, size(text))),
    final: (text) => changed(() => void (final = size(text))),
    snapshot: () => ({
      tokenizer: counter.name,
      entries: [...entries.values()].map((entry) => ({ ...entry })),
      materials: [...materials.values()].flat(),
      contexts: Object.fromEntries(contexts),
      context: final
    }),
    close() {
      closed = true;
    }
  };
}
