/** 병합표. 기호는 정수 id 로 바꿔 두고, 짝(왼쪽, 오른쪽)의 순위와 합친 기호를 숫자 키로 찾는다. */
export type MergeTable = {
  /** 바이트(0~255) → 처음 기호 id. */
  bytes: Int32Array;
  /** 키 = 왼쪽 id * SYMBOL_SPAN + 오른쪽 id, 값 = 병합 순위(작을수록 먼저). */
  ranks: Map<number, number>;
  /** 순위 → 합친 기호 id. */
  merged: Int32Array;
};

const SYMBOL_SPAN = 2 ** 21;

/** 바이트 수준 BPE 의 바이트 → 글자 대응(GPT-2 규약): 보이는 글자는 그대로, 나머지는 256 부터 차례로. */
export function byteSymbols(): string[] {
  const visible = (byte: number) => (byte >= 33 && byte <= 126) || (byte >= 161 && byte <= 172) || (byte >= 174 && byte <= 255);
  let next = 256;
  return Array.from({ length: 256 }, (_, byte) => String.fromCharCode(visible(byte) ? byte : next++));
}

export function buildMergeTable(merges: string[]): MergeTable {
  const ids = new Map<string, number>();
  const idOf = (symbol: string) => {
    let id = ids.get(symbol);
    if (id === undefined) {
      id = ids.size;
      ids.set(symbol, id);
    }
    return id;
  };
  const bytes = Int32Array.from(byteSymbols().map(idOf));
  const ranks = new Map<number, number>();
  const merged = new Int32Array(merges.length);
  merges.forEach((line, rank) => {
    const space = line.indexOf(" ");
    const left = line.slice(0, space);
    const right = line.slice(space + 1);
    ranks.set(idOf(left) * SYMBOL_SPAN + idOf(right), rank);
    merged[rank] = idOf(left + right);
  });
  if (ids.size >= SYMBOL_SPAN) throw new Error("merge table has too many symbols");
  return { bytes, ranks, merged };
}

/**
 * 조각 하나(UTF-8 바이트)가 몇 토큰이 되는가. 순위가 가장 낮은 짝부터(같으면 왼쪽부터) 합치고 남는 기호 수를 센다.
 * 연결 목록 + 최소 힙이라 긴 조각(띄어쓰기 없는 글)도 O(n log n) 이다. 힙의 낡은 항목은 꺼낼 때 순위를 다시 확인해 버린다.
 */
export function countMerged(table: MergeTable, input: Uint8Array): number {
  const size = input.length;
  if (size < 2) return size;
  const symbol = new Int32Array(size);
  const next = new Int32Array(size);
  const prev = new Int32Array(size);
  for (let i = 0; i < size; i += 1) {
    symbol[i] = table.bytes[input[i]];
    next[i] = i + 1;
    prev[i] = i - 1;
  }
  // 힙 항목 = 순위 * size + 위치: 숫자 하나의 크기 비교가 (순위, 위치) 비교와 같다.
  const heap: number[] = [];
  const push = (value: number) => {
    let at = heap.length;
    heap.push(value);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (heap[parent] <= value) break;
      heap[at] = heap[parent];
      at = parent;
    }
    heap[at] = value;
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap.pop() as number;
    if (heap.length > 0) {
      let at = 0;
      for (;;) {
        let child = at * 2 + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && heap[child + 1] < heap[child]) child += 1;
        if (heap[child] >= last) break;
        heap[at] = heap[child];
        at = child;
      }
      heap[at] = last;
    }
    return top;
  };
  const rankAt = (at: number): number | undefined => {
    const right = next[at];
    return right < size ? table.ranks.get(symbol[at] * SYMBOL_SPAN + symbol[right]) : undefined;
  };
  const offer = (at: number) => {
    const rank = rankAt(at);
    if (rank !== undefined) push(rank * size + at);
  };
  for (let i = 0; i < size - 1; i += 1) offer(i);
  let count = size;
  while (heap.length > 0) {
    const value = pop();
    const at = value % size;
    const rank = (value - at) / size;
    if (symbol[at] < 0 || rankAt(at) !== rank) continue;
    const right = next[at];
    symbol[at] = table.merged[rank];
    symbol[right] = -1;
    next[at] = next[right];
    if (next[at] < size) prev[next[at]] = at;
    count -= 1;
    if (prev[at] >= 0) offer(prev[at]);
    offer(at);
  }
  return count;
}
