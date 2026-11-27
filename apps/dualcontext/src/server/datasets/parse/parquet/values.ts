// Parquet 값 → JSON 으로 옮길 수 있는 값(순수 로직). 미리보기 응답 · 템플릿 채우기 · JSON 글이 같은 값을 보게 한다.
// bigint: 안전 정수 범위면 number, 아니면 10진 글. Date: ISO 글. 바이트 배열: base64 글. 객체 · 배열: 재귀.

export function plainValue(value: unknown): unknown {
  if (typeof value === "bigint") return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64");
  if (Array.isArray(value)) return value.map(plainValue);
  if (ArrayBuffer.isView(value)) return Array.from(value as unknown as ArrayLike<number>, (item) => plainValue(item));
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = plainValue(item);
    return out;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value;
}
