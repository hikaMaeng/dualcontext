// 개선 제안 프롬프트와 응답 해석. 들어가는 것: 현재 설명 · 키워드, 진단된 조정용 질의(Q), 경쟁 조사원, 데이터 표본(S, 서버가 읽는다: improve/data). 확인용 질의는 받지 않는다.
import type { Evidence, ImprovementDiagnosis, ImprovementSuggestion, ResearcherDraft } from "dualcontext_domain/common";
import { isRecord, labelEvidence, listFromModel, quoteBlock, quoteRule, resolveEvidence, stringField, stringList, type EvidenceTable } from "../../quote/index.js";
import { descriptionChars, maxKeywords } from "../limits.js";
import type { Diagnosed } from "./diagnose.js";

/** 모델에게 묻는 진단(자료 0 은 문구 문제가 아니라 묻지 않는다). */
export const askedDiagnoses: ImprovementDiagnosis[] = ["below-min-score", "margin-or-topk", "llm-rejected", "false-select"];

const guidance: Record<ImprovementDiagnosis, string> = {
  "below-min-score": "임베딩 점수 미달: 놓친 질의의 주제 · 어휘를 설명에 반영한다.",
  "margin-or-topk": "마진 · topK 에 밀림: 경쟁 조사원과의 차이를 설명에서 구체화한다.",
  "llm-rejected": "LLM 거절: 범위를 명시하는 문장을 넣는다.",
  "false-select": "오선택: 넓은 표현을 걷어낸다. 제외 조건은 LLM 단계에만 효과가 있다.",
  "no-material": ""
};

/** samples: 조사원 데이터의 표본(improve/data 의 improveSamples). 질의(Q)와 다른 인용 블록(samples)에 들어간다. */
export function improvePrompt(checkId: number, draft: ResearcherDraft, diagnosed: Diagnosed[], samples: Evidence[]): { prompt: string; table: EvidenceTable; diagnoses: Set<ImprovementDiagnosis> } {
  const asked = diagnosed.filter((entry) => askedDiagnoses.includes(entry.diagnosis));
  const { table, labels } = labelEvidence(
    "Q",
    asked.map((entry) => ({ kind: "run" as const, ref: `check:${checkId}/row:${entry.index}`, excerpt: entry.row.query.text }))
  );
  const sampleLabels = labelEvidence("S", samples, table).labels;
  const diagnoses = new Set(asked.map((entry) => entry.diagnosis));
  const competitors = [...new Set(asked.flatMap((entry) => (entry.row.funnel.embedding?.competitors ?? []).map((competitor) => `${competitor.name} (${competitor.score.toFixed(3)})`)))];
  const prompt = [
    `너는 검색 라우팅 설명을 고치는 편집자다. 조사원 「${draft.name}」의 점검에서 아래 질의들이 기대와 다르게 라우팅됐다.`,
    "진단마다 설명(description) 고침안과 키워드(keywords)를 제안하라. 진단별 방향:",
    [...diagnoses].map((diagnosis) => `- ${diagnosis}: ${guidance[diagnosis]}`).join("\n"),
    "제안마다 근거로 질의 번호표(Q)나 표본 번호표(S)를 1개 이상 적는다. 질의를 그대로 설명에 붙여 넣지 말고 주제로 일반화한다.",
    ...(samples.length > 0
      ? [
          "표본(S)은 이 조사원이 실제로 가진 데이터의 일부다. 현재 설명(D)이 표본과 어긋나면 설명이 틀린 것이다: 표본을 사실로 보고 설명을 표본의 주제로 고친다.",
          "표본에 나오는 주제를 제외 조건(exclude)이나 「다루지 않는다 · 포함하지 않는다」 문장에 넣지 않는다. 표본이 질의에 답할 수 있으면 그 질의의 주제를 범위에 넣는다."
        ]
      : ["이 조사원의 데이터 표본이 없다. 데이터의 범위를 모르므로 제외 조건을 새로 만들지 않는다."]),
    quoteRule,
    quoteBlock("current", [{ label: "D", text: `${draft.description}\n키워드: ${draft.keywords.join(", ")}` }]),
    quoteBlock(
      "queries",
      asked.map((entry, index) => ({ label: labels[index] as string, text: `[${entry.diagnosis}] [${entry.row.query.expect === "select" ? "선택돼야 함" : "선택되면 안 됨"}] ${entry.row.query.text}` }))
    ),
    quoteBlock("competitors", competitors.map((text, index) => ({ label: `C${index + 1}`, text }))),
    quoteBlock("samples", samples.map((evidence, index) => ({ label: sampleLabels[index] as string, text: evidence.excerpt }))),
    '출력은 JSON 하나만: {"improvements":[{"diagnosis":"below-min-score","description":"고친 설명","keywords":["..."],"scope":"","exclude":"","evidence":["Q1"]}]}'
  ].join("\n\n");
  return { prompt, table, diagnoses };
}

/** 응답 → 진단별 제안. 묻지 않은 진단 · 근거 없음 · 고칠 내용이 없는 항목은 버린다. queries 는 모델이 아니라 진단 결과에서 채운다. */
export function parseImprove(text: string, table: EvidenceTable, diagnoses: Set<ImprovementDiagnosis>, diagnosed: Diagnosed[], notes: Partial<Record<ImprovementDiagnosis, string>>): ImprovementSuggestion[] {
  const kept: ImprovementSuggestion[] = [];
  for (const entry of listFromModel("suggest", text, "improvements")) {
    if (!isRecord(entry)) continue;
    const diagnosis = entry.diagnosis as ImprovementDiagnosis;
    if (typeof diagnosis !== "string" || !diagnoses.has(diagnosis)) continue;
    const evidence = resolveEvidence(entry.evidence, table);
    const description = stringField(entry, "description", descriptionChars);
    const keywords = stringList(entry.keywords, maxKeywords);
    const scope = stringField(entry, "scope", 400);
    const exclude = stringField(entry, "exclude", 400);
    if (evidence.length === 0 || (description === "" && keywords.length === 0 && scope === "" && exclude === "")) continue;
    const routing = scope !== "" || exclude !== "" ? { ...(scope ? { scope } : {}), ...(exclude ? { exclude } : {}) } : undefined;
    kept.push({
      diagnosis,
      queries: diagnosed.filter((item) => item.diagnosis === diagnosis).map((item) => item.row.query.text),
      proposal: { ...(description ? { description } : {}), ...(keywords.length > 0 ? { keywords } : {}), ...(routing ? { routing } : {}), ...(notes[diagnosis] ? { note: notes[diagnosis] } : {}) },
      evidence
    });
  }
  return kept;
}
