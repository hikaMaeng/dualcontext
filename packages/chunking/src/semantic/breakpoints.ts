// 의미 경계 계산(순수): 이웃 문장 벡터의 거리, 분위수 문턱, 나눌 곳.
// 거리는 1 - 코사인 유사도이고 소수 넷째 자리로 반올림한다: 임베딩 서버의 부동소수 잡음이 문턱 근처 판단을 뒤집지 않게(재개 결정성).

/** 거리 반올림 단위(1e-4). */
const QUANTUM = 10_000;

/** 1 - cos(a, b) 를 소수 넷째 자리로. 영벡터가 끼면 1(관계 없음). */
export function cosineDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 1;
  const distance = 1 - dot / Math.sqrt(na * nb);
  return Math.round(distance * QUANTUM) / QUANTUM;
}

/** 최근접 순위(nearest-rank) 백분위. 빈 배열이면 null. */
export function percentile(values: number[], percent: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((percent / 100) * sorted.length)));
  return sorted[rank - 1];
}

/**
 * 나눌 곳: 거리 i(문장 i 와 i+1 사이)가 문턱 이상이고 0 보다 크면 i 뒤에서 나눈다. forced 는 언제나 나누는 곳(제목 앞).
 * 돌려주는 값: 나눌 곳 집합(문장 순번 i = 그 뒤에서 나눔)과 문턱.
 */
export function breakpoints(distances: number[], percent: number, forced: Iterable<number>): { cuts: Set<number>; threshold: number | null } {
  const threshold = percentile(distances, percent);
  const cuts = new Set<number>(forced);
  if (threshold !== null) distances.forEach((distance, i) => distance >= threshold && distance > 0 && cuts.add(i));
  return { cuts, threshold };
}

/** [lo, hi] 에서 거리가 가장 큰 곳(같으면 뒤쪽: 청크를 더 채운다). */
export function widestGap(distances: number[], lo: number, hi: number): number {
  let best = hi;
  for (let k = hi; k >= lo; k--) if (distances[k] > distances[best]) best = k;
  return best;
}
