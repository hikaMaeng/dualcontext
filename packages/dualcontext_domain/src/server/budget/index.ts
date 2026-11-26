import type { BudgetLimits, NodeCap, PlanItem } from "../../common/index.js";

/** 상한의 바닥. 의존이 아무리 많아도 글 하나가 이보다 작게 잘리지는 않는다. */
export const minCap = 300;
/** 크기 인자가 있을 때 최상위 아이템 하나의 몫에서 조립이 붙이는 제목(「## 이름」과 빈 줄) 자리로 빼는 토큰. */
export const headingReserve = 50;

const reasoningCeiling = 8_000;
const frameCeiling = 2_000;

/**
 * 창 크기에서 몫을 정한다. **상한은 호출이 창 안에서 끝나는 데 필요한 것만 둔다**(비용을 줄이려는 상한은 없다).
 * - reserve = 창의 1/3: 노드 자신의 일(틀 · 자료 · 출력 · 추론). root = 나머지: 의존 글을 받는 몫.
 * - reasoning · frame: 생성(추론)과 프롬프트 틀에 비워 두는 몫. input = 창 - reasoning: 어떤 호출의 프롬프트도 넘으면 안 되는 크기.
 * - materials: 라이터가 받는 자료의 **최소 보장** 몫(reserve/8). 실제 몫은 호출마다 남은 창만큼 늘어난다(materialsCap).
 * - node: 의존이 있는 노드의 출력 상한 = reserve - reasoning - frame - materials. 의존이 없는 노드는 root 까지 낼 수 있다.
 * 150k 창: reserve 50,000 = 추론 8,000 + 틀 2,000 + 자료 6,250 + 출력 33,750, root 100,000, input 142,000.
 * 창이 0 이하면 예산을 쓰지 않는다(null).
 */
export function budgetLimits(window: number | undefined): BudgetLimits | null {
  if (!window || window <= 0) return null;
  const reserve = Math.floor(window / 3);
  const reasoning = Math.min(reasoningCeiling, Math.floor(reserve / 4));
  const frame = Math.min(frameCeiling, Math.floor(reserve / 8));
  const materials = Math.floor(reserve / 8);
  return { window, reserve, root: window - reserve, reasoning, frame, input: window - reasoning, materials, node: reserve - reasoning - frame - materials };
}

/**
 * 이번 라이터 호출이 자료에 쓸 수 있는 토큰: 입력 한도에서 틀 · 실제로 받는 의존 글(provided) · 출력 몫을 뺀 나머지. 최소 보장 몫 아래로는 내려가지 않는다.
 * outputCap 은 이 노드의 출력 상한이다. 출력 몫은 limits.node 를 넘겨 잡지 않는다(상한이 커도 그만큼 비워 두지 않는다).
 */
export function materialsCap(limits: BudgetLimits, provided: number, outputCap: number = limits.node): number {
  return Math.max(limits.materials, limits.input - limits.frame - provided - Math.min(outputCap, limits.node));
}

/**
 * 의존 그래프에서 노드마다 상한을 위에서 아래로 정한다. 각 노드는 별도 컨텍스트에서 돌기 때문에 한 단계만 보면 된다.
 * - 조립(최상위 아이템을 합친 글이 답변 · 평가 · 최종 축약에 들어간다): 최상위 하나의 몫 = root / (최상위 수 + pendingTops).
 * - 부모 p 가 의존 글 하나에 줄 수 있는 몫 = root / p 의 의존 수.
 * - 노드의 출력 상한 = min(자기 천장, 최상위면 조립 몫, 모든 부모의 몫). 자기 천장 = 의존이 없으면 root, 있으면 limits.node. 바닥은 minCap.
 * pendingTops 는 보강 라운드에서 늘 수 있는 최상위 아이템 수다(몫을 미리 남긴다).
 * output 은 호출자가 고른 최종 출력의 크기(토큰)다. 있으면 조립 몫 = output(root 를 넘지 않는다) / 최상위 수 - headingReserve 이고,
 * 최종 라이터가 없으므로 최상위 글을 **만들 때** 나눠 갖는다. 사전 아이템의 상한에는 영향이 없다(직전 노드와의 관계만 본다).
 */
export function planCaps(items: Pick<PlanItem, "id" | "needs" | "top">[], limits: BudgetLimits, pendingTops = 0, output?: number): Map<string, NodeCap> {
  const tops = Math.max(1, items.filter((item) => item.top).length + Math.max(0, pendingTops));
  const rootShare = output === undefined ? Math.floor(limits.root / tops) : Math.floor(Math.min(output, limits.root) / tops) - headingReserve;
  const shareOf = (item: Pick<PlanItem, "needs">) => Math.max(minCap, Math.floor(limits.root / Math.max(1, item.needs.length)));
  const ceilingOf = (item: Pick<PlanItem, "needs">) => (item.needs.length === 0 ? limits.root : limits.node);
  const caps = new Map<string, NodeCap>(items.map((item) => [item.id, { cap: item.top ? Math.min(ceilingOf(item), rootShare) : ceilingOf(item), share: shareOf(item) }]));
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
