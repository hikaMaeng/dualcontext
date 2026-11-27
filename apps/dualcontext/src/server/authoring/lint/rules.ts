// 정적 검사 규칙(순수): 글만 보고 판정하는 것들. 이웃 유사도는 벡터가 필요해 index.ts 가 맡는다.
import { lintShortDescriptionChars, type LintWarning, type ResearcherDraft } from "dualcontext_domain/common";

/**
 * 만능 표현: 범위를 정하지 않아 LLM 이 무관한 질의에도 고르게 만드는 문구(출발값).
 * 근거: 웹 검색 설명 「일반 사실」을 좁히자 LLM 의 무관 질의 정답이 1/12 → 12/12(test/20261113/dualcontext-routing-none_report.md).
 */
export const catchAllPhrases = ["모든 질문", "모든 주제", "모든 분야", "무엇이든", "어떤 질문이든", "어떤 주제든", "일반 사실", "일반 지식", "일반적인 정보", "다양한 주제", "광범위한", "기타 모든", "anything", "any question", "any topic", "all topics", "general knowledge", "everything"];

/** 이웃과 과도한 유사로 보는 라우팅 글 코사인(출발값). */
export const neighborSimilarityLimit = 0.9;

/** 라우터 프롬프트가 「이름을 직접 말할 때만」 고르라고 요구하는지(코드 그룹 라우터 같은 것). */
export const requiresName = (prompt: string): boolean =>
  /(이름|명칭)[^\n]{0,20}(직접|명시|언급|말할|말한)|(직접|명시적으로)[^\n]{0,20}(이름|명칭)|explicitly[^\n]{0,20}(name|mention)|name[^\n]{0,20}(explicit|mention)/i.test(prompt);

/**
 * 글 규칙: 빈 설명 · 짧은 설명(lintShortDescriptionChars) · 만능 표현 · 키워드에만 있는 용어 · 라우터가 요구하는 이름 누락.
 * routerPrompts: 이 조사원을 판정하는 갈래(그룹 라우터 또는 개별 라우터)의 LLM 단계 프롬프트.
 */
export function textWarnings(draft: Pick<ResearcherDraft, "name" | "description" | "keywords">, routerPrompts: string[]): LintWarning[] {
  const warnings: LintWarning[] = [];
  const description = draft.description.trim();
  const lowered = description.toLowerCase();
  if (description === "") warnings.push({ code: "empty-description" });
  else if ([...description].length < lintShortDescriptionChars) warnings.push({ code: "short-description", value: [...description].length, threshold: lintShortDescriptionChars });
  const catchAll = catchAllPhrases.filter((phrase) => lowered.includes(phrase.toLowerCase()));
  if (catchAll.length > 0) warnings.push({ code: "catch-all", terms: catchAll });
  // LLM 단계는 키워드를 보지 않는다: 키워드에만 있는 용어는 LLM 판정에 닿지 않는다.
  const known = `${draft.name}\n${description}`.toLowerCase();
  const keywordOnly = draft.keywords.map((keyword) => keyword.trim()).filter((keyword) => keyword !== "" && !known.includes(keyword.toLowerCase()));
  if (keywordOnly.length > 0) warnings.push({ code: "keyword-only-term", terms: keywordOnly });
  const name = draft.name.trim();
  if (name !== "" && routerPrompts.some(requiresName) && !lowered.includes(name.toLowerCase()) && !draft.keywords.some((keyword) => keyword.trim().toLowerCase() === name.toLowerCase())) {
    warnings.push({ code: "missing-router-name", terms: [name] });
  }
  return warnings;
}
