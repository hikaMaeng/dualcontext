import type { BudgetLimits, NodeCap, PlanItem } from "../../common/index.js";

/** 상한의 바닥. 의존이 아무리 많아도 글 하나가 이보다 작게 잘리지는 않는다. */
export const minCap = 300;

const nodeCeiling = 8_000;
const reasoningCeiling = 8_000;
const frameCeiling = 2_000;

/**
 * 창 크기에서 몫을 정한다. 창의 1/3 이 노드 자신의 일(reserve), 나머지가 의존 글(root).
 * reserve 안에서 출력 상한 · 추론 · 틀을 뺀 것이 자료 몫이다(150k 창: 50k = 8k + 8k + 2k + 자료 32k). 작은 창에서는 각각 reserve 의 1/2 · 1/4 · 1/8 로 줄어 음수가 되지 않는다.
 * 창이 0 이하면 예산을 쓰지 않는다(null).
 */
export function budgetLimits(window: number | undefined): BudgetLimits | null {
  if (!window || window <= 0) return null;
  const reserve = Math.floor(window / 3);
  const node = Math.min(nodeCeiling, Math.floor(reserve / 2));
  const reasoning = Math.min(reasoningCeiling, Math.floor(reserve / 4));
  const frame = Math.min(frameCeiling, Math.floor(reserve / 8));
  return { window, reserve, root: window - reserve, node, materials: reserve - node - reasoning - frame };
}

/**
 * 의존 그래프에서 노드마다 상한을 위에서 아래로 정한다. 각 노드는 별도 컨텍스트에서 돌기 때문에 한 단계만 보면 된다.
 * - 조립(최상위 아이템을 합친 글이 답변 · 평가 · 최종 축약에 들어간다): 최상위 하나의 몫 = root / (최상위 수 + pendingTops).
 * - 부모 p 가 의존 글 하나에 줄 수 있는 몫 = root / p 의 의존 수.
 * - 노드의 출력 상한 = min(절대 상한, 최상위면 조립 몫, 모든 부모의 몫). 바닥은 minCap.
 * pendingTops 는 보강 라운드에서 늘 수 있는 최상위 아이템 수다(몫을 미리 남긴다).
 */
export function planCaps(items: Pick<PlanItem, "id" | "needs" | "top">[], limits: BudgetLimits, pendingTops = 0): Map<string, NodeCap> {
  const tops = items.filter((item) => item.top).length + Math.max(0, pendingTops);
  const rootShare = Math.floor(limits.root / Math.max(1, tops));
  const shareOf = (item: Pick<PlanItem, "needs">) => Math.max(minCap, Math.min(limits.node, Math.floor(limits.root / Math.max(1, item.needs.length))));
  const caps = new Map<string, NodeCap>(items.map((item) => [item.id, { cap: item.top ? Math.min(limits.node, rootShare) : limits.node, share: shareOf(item) }]));
  for (const parent of items) {
    const share = shareOf(parent);
    for (const need of parent.needs) {
      const child = caps.get(need);
      if (child) child.cap = Math.min(child.cap, share);
    }
  }
  for (const entry of caps.values()) entry.cap = Math.max(minCap, entry.cap);
  return caps;
}
