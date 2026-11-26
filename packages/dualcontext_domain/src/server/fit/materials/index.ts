import type { Material, Pair } from "../../../common/index.js";

const textOf = (material: Material, text = material.text) => `${material.title}\n${text}`;
const omitted = (chars: number) => `…(이하 ${chars}자 생략)`;

/** 자료 하나의 뒤를 잘라 limit 토큰 안에 넣는다(앞부분 + 생략 표지). 한 글자도 못 담으면 null. */
function truncate(material: Material, limit: number, count: (text: string) => number): Material | null {
  const at = (length: number) => {
    // 서로게이트 쌍의 가운데서 자르지 않는다.
    const end = /[\uD800-\uDBFF]/.test(material.text.charAt(length - 1)) ? length - 1 : length;
    return `${material.text.slice(0, end)}\n${omitted(material.text.length - end)}`;
  };
  let low = 0;
  let high = material.text.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (count(textOf(material, at(middle))) <= limit) low = middle;
    else high = middle - 1;
  }
  return low > 0 && count(textOf(material, at(low))) <= limit ? { ...material, text: at(low) } : null;
}

export type TrimmedResearcher = { name: string; before: number; after: number };

export type TrimmedMaterials = {
  pairs: Pair[];
  /** 조사원 하나의 몫(토큰). */
  share: number;
  /** 몫을 넘어 자른 조사원들. */
  cut: TrimmedResearcher[];
};

/**
 * 라이터가 취합하기 전에 조사원마다의 출력을 몫에 맞춰 자른다. 몫 = cap(이 노드의 조사원 예산) / 조사원 수(라우터가 선정한 조사원, 자료가 없는 조사원도 센다).
 * 남는 몫은 다른 조사원에게 넘기지 않는다. 몫을 넘는 조사원은 수집기의 순위대로 담다가 처음 넘치는 자료의 뒤를 자르고 그 뒤 자료는 버린다.
 * 같은 조사원의 쌍들은 같은 자료를 가지므로 조사원마다 한 번만 센다. 아무도 넘지 않으면 받은 배열을 그대로 돌려준다.
 */
export function trimMaterials(pairs: Pair[], cap: number, count: (text: string) => number): TrimmedMaterials {
  const found = new Map<number, Pair>();
  for (const pair of pairs) if (!found.has(pair.researcher.id)) found.set(pair.researcher.id, pair);
  const share = Math.floor(cap / Math.max(1, found.size));
  const kept = new Map<number, Material[]>();
  const cut: TrimmedResearcher[] = [];
  for (const [id, { researcher, materials }] of found) {
    const sizes = materials.map((material) => count(textOf(material)));
    const before = sizes.reduce((sum, size) => sum + size, 0);
    if (before <= share) continue;
    const taken: Material[] = [];
    let used = 0;
    for (const [index, material] of materials.entries()) {
      if (used + sizes[index] <= share) {
        taken.push(material);
        used += sizes[index];
        continue;
      }
      const piece = truncate(material, share - used, count);
      if (piece) {
        taken.push(piece);
        used += count(textOf(piece));
      }
      break;
    }
    kept.set(id, taken);
    cut.push({ name: researcher.name, before, after: used });
  }
  if (cut.length === 0) return { pairs, share, cut };
  return { pairs: pairs.map((pair) => ({ ...pair, materials: kept.get(pair.researcher.id) ?? pair.materials })), share, cut };
}
