// 코드가 붙이는 제안 note. 화면 문구라 글이 아니라 리소스 키를 싣는다(화면이 t[...] 로 옮긴다. 키 · 번역: assets/i18n).
// 라우터 설정 변경(그룹 분리 · 개별 라우터 · 자료 minScore)은 다른 조사원에 영향이 있어 note 로 제안만 한다.
import type { ImprovementDiagnosis } from "dualcontext_domain/common";

export const improvementNotes: Partial<Record<ImprovementDiagnosis, string>> = {
  "margin-or-topk": "researchers.routing.improve.margin.message",
  "false-select": "researchers.routing.improve.falseselect.message",
  "no-material": "researchers.routing.improve.material.message"
};
