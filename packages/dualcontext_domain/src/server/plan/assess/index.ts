import type { AssessedFact, AssessReason, ItemAssessment } from "../../../common/index.js";
import { quotableText } from "../../write/index.js";
import type { FactClaim, Provided } from "../ports.js";

/** 판정 상한. 넘는 입력은 조사를 생략하지 않는다. see apps/dualcontext/docs/gap-design.md */
export const assessLimits = Object.freeze({ facts: 12, fact: 200, quote: 300, minQuote: 12, search: 600 });

/** 대조용 정규화. 폴더 조사원의 발췌에는 일치 단어를 감싼 `<b>` 태그가 섞여 있어 지운다(모델은 태그를 빼고 인용한다). */
const normalize = (text: string) => text.replace(/<\/?b>/g, "").normalize("NFKC").replace(/\s+/g, " ").trim();

/** 조사로 가는 판정. */
export const research = (reason: AssessReason, facts: AssessedFact[] = []): ItemAssessment => ({ decision: "research", reason, outcome: "pending", facts });

/**
 * 모델이 낸 사실 목록을 받은 글과 대조해 결정한다. 사실이 1~12개이고 **전부** 확인돼야 skip 이다.
 * 확인: source 가 받은 글 번호 · volatile 아님 · 길이 상한 안 · 정규화한 인용이 12자 이상이며 그 글의 인용 가능 범위에 있다.
 * prepared 와 ids 는 같은 순서다(ids[i] = prepared[i] 를 만든 사전 아이템 id).
 */
export function judgeFacts(claims: FactClaim[], prepared: Provided[], ids: string[]): ItemAssessment {
  if (claims.length === 0) return research("no-facts");
  const quotable = prepared.map((entry) => normalize(quotableText(entry.context)));
  const facts: AssessedFact[] = claims.slice(0, assessLimits.facts).map((claim) => {
    const index = claim.source !== null && Number.isInteger(claim.source) && claim.source >= 0 && claim.source < prepared.length ? claim.source : null;
    const quote = claim.quote === null ? "" : normalize(claim.quote);
    const quoted =
      index !== null &&
      claim.volatile === false &&
      claim.fact.length <= assessLimits.fact &&
      claim.quote !== null &&
      claim.quote.length <= assessLimits.quote &&
      quote.length >= assessLimits.minQuote &&
      quotable[index].includes(quote);
    return {
      fact: claim.fact.slice(0, assessLimits.fact),
      source: index === null ? null : (ids[index] ?? null),
      quote: claim.quote === null ? null : claim.quote.slice(0, assessLimits.quote),
      quoted
    };
  });
  if (claims.length > assessLimits.facts) return research("too-many-facts", facts);
  return facts.every((fact) => fact.quoted) ? { decision: "skip", reason: "covered", outcome: "pending", facts } : research("gaps", facts);
}

/** 조사 문장에 덧붙일 빈틈(확인되지 않은 사실). 합계 길이가 상한을 넘으면 뒤의 것을 버린다. */
export function gapsOf(assessment: ItemAssessment): string[] {
  const gaps: string[] = [];
  let used = 0;
  for (const { fact, quoted } of assessment.facts) {
    if (quoted) continue;
    if (used + fact.length > assessLimits.search && gaps.length > 0) break;
    gaps.push(fact);
    used += fact.length;
  }
  return gaps;
}
