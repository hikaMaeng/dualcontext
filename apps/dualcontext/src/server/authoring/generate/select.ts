// 생성 질의의 순수 검사: 표본 문장 베끼기 판정, 중복 제거, 확인용(verify) 떼기.
import type { RoutingQueryInput } from "dualcontext_domain/common";

/** 표본과 이 길이(공백 접은 문자) 이상 연속으로 같으면 베낀 질의로 본다. 한국어 16자는 대략 어절 대여섯 개다(출발값, 측정 아님). */
export const copyRunChars = 16;

const normalize = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** 질의가 근거 글을 베꼈는가: 질의 전체가 근거에 들어 있거나, copyRunChars 이상 같은 구간이 있다. */
export function copiesSource(query: string, sources: string[]): boolean {
  const q = normalize(query);
  for (const source of sources.map(normalize)) {
    if (q.length >= 8 && source.includes(q)) return true;
    for (let start = 0; start + copyRunChars <= q.length; start++) if (source.includes(q.slice(start, start + copyRunChars))) return true;
  }
  return false;
}

/** 같은 글(공백 · 대소문자 무시)은 처음 것만. */
export function uniqueTexts<T extends { text: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = normalize(item.text);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * 종류(kind)마다 share 비율만큼 확인용으로 뗀다. 개수 = round(종류 수 × share), 고르게 떨어진 자리(끝에서부터 같은 간격)를 고른다.
 * 결정적이다: 같은 입력이면 같은 질의가 확인용이 된다.
 */
export function splitVerify(queries: RoutingQueryInput[], share: number): RoutingQueryInput[] {
  const ratio = Math.min(1, Math.max(0, share));
  const byKind = new Map<string, number[]>();
  queries.forEach((query, index) => byKind.set(query.kind, [...(byKind.get(query.kind) ?? []), index]));
  const verify = new Set<number>();
  for (const indexes of byKind.values()) {
    const count = Math.round(indexes.length * ratio);
    const step = count > 0 ? indexes.length / count : 0;
    for (let position = 0; position < count; position++) verify.add(indexes[indexes.length - 1 - Math.floor(position * step)] as number);
  }
  return queries.map((query, index) => ({ ...query, purpose: verify.has(index) ? "verify" : "tune" }));
}
