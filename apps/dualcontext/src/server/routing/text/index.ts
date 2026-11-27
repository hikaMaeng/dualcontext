// 조사원이 라우팅에 내보이는 글. 실제 라우팅(routing/index)과 작성 점검(authoring/*)이 같은 규칙을 써야 점수가 일치한다.
import type { Researcher } from "dualcontext_domain/common";

/** 임베딩 단계의 후보 글(기존 규칙): 이름 + 설명 + 키워드. 임베딩 캐시 키(embedding_key)도 이 글로 만든다. */
export const researcherText = (researcher: Pick<Researcher, "name" | "description" | "keywords">): string => `${researcher.name}
${researcher.description}
${researcher.keywords.join(", ")}`;

/**
 * LLM 단계의 후보 줄. score 가 있으면 앞 임베딩 단계의 유사도다.
 * scope(R4)가 켜지면 routing.scope · exclude 를 설명 뒤에 붙인다. 꺼져 있거나 값이 비면 기존 줄과 글자 하나까지 같다.
 */
export function researcherLine(researcher: Researcher, score?: number, options: { scope?: boolean } = {}): string {
  const scope = options.scope ? researcher.routing?.scope?.trim() : "";
  const exclude = options.scope ? researcher.routing?.exclude?.trim() : "";
  return `id=${researcher.id} | ${researcher.name} | ${researcher.description}${scope ? ` | 범위: ${scope}` : ""}${exclude ? ` | 제외: ${exclude}` : ""}${score === undefined ? "" : ` | 유사도 ${score.toFixed(3)}`}`;
}
