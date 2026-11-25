import type { Material, Pair } from "../../../common/index.js";
import { cutToFit } from "../cut/index.js";

/** 이보다 작게 남을 자료는 싣지 않는다(토큰). */
const minPiece = 100;

const textOf = (material: Material) => `${material.title}\n${material.text}`;

/**
 * 라이터에 건네는 조사 자료를 상한에 맞춘다. 같은 조사원의 쌍들은 같은 자료를 가지므로 조사원마다 한 번만 센다.
 * 조사원들의 첫 자료, 둘째 자료 … 순으로 돌아가며 담고(수집기의 순위를 따른다), 들어가지 않는 자료는 남은 몫만큼 덜어 싣는다.
 * 상한 안이면 받은 배열을 그대로 돌려준다.
 */
export function trimMaterials(pairs: Pair[], cap: number, query: string, count: (text: string) => number): { pairs: Pair[]; before: number; after: number; trimmed: boolean } {
  const found = new Map<number, Material[]>();
  for (const pair of pairs) if (!found.has(pair.researcher.id)) found.set(pair.researcher.id, pair.materials);
  const before = [...found.values()].flat().reduce((sum, material) => sum + count(textOf(material)), 0);
  if (before <= cap) return { pairs, before, after: before, trimmed: false };
  const kept = new Map<number, Material[]>([...found.keys()].map((id) => [id, []]));
  const rows = Math.max(...[...found.values()].map((materials) => materials.length));
  let used = 0;
  for (let row = 0; row < rows; row += 1) {
    // 같은 순위의 자료는 남은 몫을 고르게 나눈다(앞 조사원이 몫을 다 쓰지 않게).
    const waiting = [...found].filter(([, materials]) => materials[row]);
    waiting.forEach(([id, materials], index) => {
      const material = materials[row];
      const share = Math.floor((cap - used) / (waiting.length - index));
      const size = count(textOf(material));
      if (size <= share) {
        kept.get(id)?.push(material);
        used += size;
        return;
      }
      if (share < minPiece) return;
      const text = cutToFit(material.text, share - count(material.title), query, count);
      if (text === "") return;
      kept.get(id)?.push({ ...material, text });
      used += count(textOf({ ...material, text }));
    });
  }
  return { pairs: pairs.map((pair) => ({ ...pair, materials: kept.get(pair.researcher.id) ?? [] })), before, after: used, trimmed: true };
}
