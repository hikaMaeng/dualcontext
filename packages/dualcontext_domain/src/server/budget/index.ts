import type { BudgetLimits, NodeCap, PlanItem } from "../../common/index.js";

/** 상한의 바닥. 의존이 아무리 많아도 글 하나가 이보다 작게 잘리지는 않는다. */
export const minCap = 300;
/** 크기 인자가 있을 때 최상위 아이템 하나의 몫에서 조립이 붙이는 제목(「## 이름」과 빈 줄) 자리로 빼는 토큰. */
export const headingReserve = 50;

const reasoningCeiling = 8_000;
const frameCeiling = 1_000;
/** 노드가 출력(추론 포함)에 비워 두는 창의 비율(%). */
const reservePercent = 33;

/**
 * 노드의 라이터 창을 나눈다: 창 = 프롬프트 틀(frame) + 출력 여유(reserve, 창의 33%, 추론 포함) + 입력 예산(root).
 * 입력 예산은 조사원 결과(x)와 의존 컨텍스트(y)가 함께 쓴다(inputShare).
 * - node: 어떤 노드든 글 하나의 출력 상한 = reserve - reasoning. input = 창 - reasoning: 어떤 호출의 프롬프트도 넘으면 안 되는 크기.
 * 150k 창: reserve 49,500 = 추론 8,000 + 출력 41,500, 틀 1,000, root 99,500, input 142,000.
 * 창이 0 이하면 예산을 쓰지 않는다(null).
 */
export function budgetLimits(window: number | undefined): BudgetLimits | null {
  if (!window || window <= 0) return null;
  const reserve = Math.floor((window * reservePercent) / 100);
  const reasoning = Math.min(reasoningCeiling, Math.floor(reserve / 4));
  const frame = Math.min(frameCeiling, Math.floor(reserve / 8));
  return { window, reserve, root: window - reserve - frame, reasoning, frame, input: window - reasoning, node: reserve - reasoning };
}

/**
 * 의존 노드가 dependencies 개인 노드에서 조사원 결과(x)와 의존 컨텍스트 하나(y)가 각각 받는 토큰: 입력 예산 / (1 + 의존 수), 즉 x : y1 : y2 … = 1 : 1 : 1.
 * 의존이 없으면 조사원 결과가 입력 예산 전부를 쓴다. 바닥은 minCap.
 */
export function inputShare(limits: BudgetLimits, dependencies: number): number {
  return Math.max(minCap, Math.floor(limits.root / (1 + Math.max(0, dependencies))));
}

/**
 * 의존 그래프에서 노드마다 상한을 위에서 아래로 정한다. 각 노드는 별도 컨텍스트에서 돌기 때문에 직전 노드와의 관계만 본다(전파하지 않는다).
 * - 조립(최상위 아이템을 합친 글이 답변 · 평가 · 최종 축약에 들어간다): 최상위 하나의 몫 = root / (최상위 수 + pendingTops).
 * - 부모 p 가 의존 글 하나에 주는 몫(share) = inputShare(p 의 의존 수). 같은 크기가 p 의 조사원 결과 몫이다.
 * - 노드의 출력 상한 = min(limits.node, 최상위면 조립 몫, 모든 부모의 몫). 자기 의존 수는 자기 출력 상한을 바꾸지 않는다. 바닥은 minCap.
 * pendingTops 는 보강 라운드에서 늘 수 있는 최상위 아이템 수다(몫을 미리 남긴다).
 * output 은 호출자가 고른 최종 출력의 크기(토큰)다. 있으면 조립 몫 = output(root 를 넘지 않는다) / 최상위 수 - headingReserve 이고,
 * 최종 라이터가 없으므로 최상위 글을 **만들 때** 나눠 갖는다. 사전 아이템의 상한에는 영향이 없다(직전 노드와의 관계만 본다).
 */
export function planCaps(items: Pick<PlanItem, "id" | "needs" | "top">[], limits: BudgetLimits, pendingTops = 0, output?: number): Map<string, NodeCap> {
  const tops = Math.max(1, items.filter((item) => item.top).length + Math.max(0, pendingTops));
  const rootShare = output === undefined ? Math.floor(limits.root / tops) : Math.floor(Math.min(output, limits.root) / tops) - headingReserve;
  const shareOf = (item: Pick<PlanItem, "needs">) => inputShare(limits, item.needs.length);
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
