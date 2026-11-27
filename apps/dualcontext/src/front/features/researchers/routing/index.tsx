import type { ResearcherDraft } from "dualcontext_domain/common";
import type { Texts } from "../../../i18n";
import { RSC } from "./resource";

/**
 * 조사원 폼의 「라우팅」 카드(담당 H). 순서: 초안(draft) → 점검 질의(queries) → 깔때기(funnel) → 분석 기록(findings) → 개선.
 * 폼의 저장하지 않은 상태를 draft 로 받아 점검하고, 작성자가 받아들인 제안만 onApply 로 폼에 반영한다(자동 저장 없음).
 * API: dualcontext_domain 의 authoring/api.ts 계약(/authoring/*, /routing-queries*, /routing-findings*).
 */
export type RoutingCardProps = {
  draft: ResearcherDraft;
  onApply: (patch: Partial<Pick<ResearcherDraft, "description" | "keywords" | "routing">>) => void;
  t: Texts;
};

export function RoutingCard({ t }: RoutingCardProps) {
  return (
    <fieldset data-testid="researcher-routing-card" className="grid gap-3 rounded-md border border-line p-3">
      <legend className="px-1 text-sm text-muted">{t[RSC.RESEARCHERS_ROUTING_TITLE_TEXT]}</legend>
    </fieldset>
  );
}
