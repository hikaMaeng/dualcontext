// 제안이 데이터가 다루는 주제를 제외하는지(순수). 설명이 데이터와 반대일 때 모델이 기존 설명을 사실로 받아 「데이터의 주제는 다루지 않는다」를
// 더하는 일이 있다(인수 검증 관찰 6). 제외 조건(routing.exclude)과 설명 속 제외 문장의 낱말이 표본 여러 곳에 나오면 그 낱말을 돌려준다.
import type { Evidence, ImprovementSuggestion } from "dualcontext_domain/common";
import { termsOf } from "../../profile/terms.js";

/** 제외 문장으로 보는 표지(한국어 · 영어). */
const exclusion = /(제외|포함하지\s*않|포함되지\s*않|다루지\s*않|해당하지\s*않|취급하지\s*않|관련\s*없|않습니다|않는다|\bexclud|\bnot\s+(?:include|cover|handle)|\bexcept\b)/iu;
/** 어느 자료에나 나오는 말이라 충돌 근거로 쓰지 않는다. */
const generic = new Set(["자료", "문서", "내용", "관련", "정보", "주제", "질문", "질의", "기타", "포함", "제외", "답변", "data", "document", "documents", "topic", "topics", "question", "questions"]);

/** 표본 n 개 중 이만큼 이상에 나오는 낱말을 「데이터가 다루는 낱말」로 본다(표본이 1~2개면 1개). */
export const minSampleHits = (samples: number): number => (samples <= 2 ? 1 : Math.max(2, Math.ceil(samples * 0.15)));

/**
 * 설명에서 제외 표지가 있는 마디들. 문장을 쉼표 · 연결 어미(-며 · -고 · -지만 · -으나)에서 다시 나눠, 「A 에 한정되며 B 는 포함하지 않는다」의
 * 범위 쪽(A)은 빼고 제외 쪽(B)만 남긴다.
 */
export function exclusionClauses(description: string): string[] {
  return description
    .split(/(?<=[.!?。])\s+|\n+/u)
    .flatMap((sentence) => sentence.split(/[,，;；]|(?<=\p{Script=Hangul})(?:며|고|지만|으나|나)\s/u))
    .filter((clause) => exclusion.test(clause));
}

/**
 * 제안의 제외 조건 · 제외 문장에 든 낱말 중 데이터 표본 여러 곳(minSampleHits)에 나오는 것. 없으면 빈 배열.
 * 범위(scope) · 키워드는 보지 않는다(데이터 낱말이 들어가는 것이 정상이다).
 */
export function dataConflictTerms(proposal: ImprovementSuggestion["proposal"], samples: Evidence[]): string[] {
  if (samples.length === 0) return [];
  const excluded = [proposal.routing?.exclude ?? "", ...exclusionClauses(proposal.description ?? "")].join("\n");
  if (excluded.trim() === "") return [];
  const hits = new Map<string, number>();
  for (const sample of samples) for (const key of new Set(termsOf(sample.excerpt).map((term) => term.key))) hits.set(key, (hits.get(key) ?? 0) + 1);
  const needed = minSampleHits(samples.length);
  const found: string[] = [];
  for (const { key, form } of termsOf(excluded)) {
    if (generic.has(key) || found.some((term) => term.toLowerCase() === key)) continue;
    if ((hits.get(key) ?? 0) >= needed) found.push(form);
  }
  return found;
}
