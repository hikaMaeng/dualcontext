// 초안 제안 프롬프트와 응답 해석. 들어가는 것(모두 인용 자료): 프로필 표본(S) · 주제 · 용어, 그룹 라우터 프롬프트(R), 이웃 조사원(N), 열린 분석 기록(F).
// 분석 기록은 지시가 아니라 인용이다(설계: 초안 프롬프트에 넣을 때도 인용으로 다룬다). 표본이 있으면 표본 근거(S)가 하나도 없는 초안은 버린다.
import type { DataProfile, DraftSuggestion, Evidence, NeighborComparison, ResearcherDraft, RoutingFinding, StageConfig } from "dualcontext_domain/common";
import { isRecord, labelEvidence, listFromModel, quoteBlock, quoteRule, resolveEvidence, stringField, stringList, type EvidenceTable } from "../../quote/index.js";
import { descriptionChars, maxKeywords } from "../limits.js";

export const maxDrafts = 2;
const dataKinds = new Set<Evidence["kind"]>(["chunk", "title", "symbol", "readme"]);

/** 라우터 단계 → 작성자가 맞춰야 할 글: LLM 단계 프롬프트와 임베딩 기준값. */
export function routerLines(name: string, stage: StageConfig): string[] {
  return stage.steps.map((step, index) =>
    step.type === "llm"
      ? `${name} 단계 ${index + 1} (llm, topK ${step.topK}${step.allowNone ? ", 없음 허용" : ""}): ${step.prompt}`
      : step.type === "embedding"
        ? `${name} 단계 ${index + 1} (embedding): minScore ${step.minScore}, margin ${step.margin}, topK ${step.topK}`
        : `${name} 단계 ${index + 1} (keyword): topK ${step.topK}`
  );
}

export type DraftInputs = {
  draft: ResearcherDraft;
  profile: DataProfile;
  router: { name: string; stage: StageConfig } | null;
  neighbors: NeighborComparison;
  findings: RoutingFinding[];
};

export function draftPrompt(inputs: DraftInputs): { prompt: string; table: EvidenceTable; scoped: boolean } {
  const { draft, profile, router, neighbors, findings } = inputs;
  const { table, labels } = labelEvidence("S", profile.samples);
  const findingLabels = labelEvidence(
    "F",
    findings.map((finding) => ({ kind: "finding" as const, ref: String(finding.id), excerpt: finding.observation.slice(0, 300) })),
    table
  ).labels;
  const stages = [router, draft.router ? { name: "개별 라우터", stage: draft.router } : null].filter((entry): entry is { name: string; stage: StageConfig } => entry !== null);
  // R4 범위 옵션(llm scope)을 켠 라우터만 범위 · 제외 조건을 읽는다. 그때만 묻는다.
  const scoped = stages.some((entry) => entry.stage.steps.some((step) => step.type === "llm" && step.scope === true));
  const prompt = [
    `너는 검색 라우팅용 조사원 설명을 쓰는 편집자다. 조사원 「${draft.name}」(${draft.type})의 설명(description)과 키워드(keywords) 초안을 최대 ${maxDrafts}개 제안하라.`,
    "라우터는 이름 + 설명 + 키워드로 임베딩 유사도를 재고, LLM 단계는 이름 · 설명만 본다(키워드는 보지 않는다). 설명에 없는 것은 라우팅에 없다.",
    "자료에 실제로 있는 주제 · 용어 · 식별자를 구체적으로 쓰고, 이웃 조사원과 겹치는 넓은 표현(만능 문구)은 피한다. 라우터 프롬프트가 요구하는 형식이 있으면 따른다.",
    scoped ? "라우터가 범위 · 제외 조건을 읽으므로 scope(맡는 범위)와 exclude(맡지 않는 것)도 한 문장씩 제안한다." : "",
    "초안마다 rationale(이유 한두 문장)과 근거 번호표(S · F)를 1개 이상 적는다. 표본(S)이 있으면 표본 근거를 반드시 하나 이상 포함한다.",
    quoteRule,
    quoteBlock("current", [{ label: "D", text: `${draft.description}\n키워드: ${draft.keywords.join(", ")}` }]),
    quoteBlock("samples", profile.samples.map((evidence, index) => ({ label: labels[index] as string, text: evidence.excerpt }))),
    quoteBlock("profile", [
      { label: "P1", text: `주제: ${profile.topics.map((topic) => topic.label).join(", ")}` },
      { label: "P2", text: `용어: ${profile.terms.map((term) => term.term).join(", ")}` },
      { label: "P3", text: `제목: ${profile.titles.slice(0, 20).join(", ")}` }
    ]),
    quoteBlock("router", stages.flatMap((entry) => routerLines(entry.name, entry.stage)).map((text, index) => ({ label: `R${index + 1}`, text }))),
    quoteBlock("neighbors", neighbors.neighbors.map((neighbor, index) => ({ label: `N${index + 1}`, text: `${neighbor.name} (유사도 ${neighbor.similarity}) 겹침: ${neighbor.shared.join(", ")} / 이웃만: ${neighbor.onlyNeighbor.join(", ")}` }))),
    quoteBlock("findings", findings.map((finding, index) => ({ label: findingLabels[index] as string, text: finding.observation }))),
    `출력은 JSON 하나만: {"drafts":[{"description":"설명","keywords":["..."],${scoped ? '"scope":"","exclude":"",' : ""}"rationale":"이유","evidence":["S1"]}]}`
  ]
    .filter((part) => part !== "")
    .join("\n\n");
  return { prompt, table, scoped };
}

/** 응답 → 초안. 설명이 비었거나 근거가 없거나(표본이 있는데 표본 근거가 없음 포함) 하면 버린다. */
export function parseDrafts(text: string, table: EvidenceTable, requireData: boolean, scoped: boolean): DraftSuggestion[] {
  const kept: DraftSuggestion[] = [];
  for (const entry of listFromModel("suggest", text, "drafts")) {
    if (!isRecord(entry)) continue;
    const description = stringField(entry, "description", descriptionChars);
    const evidence = resolveEvidence(entry.evidence, table);
    if (description === "" || evidence.length === 0 || (requireData && !evidence.some((item) => dataKinds.has(item.kind)))) continue;
    const scope = scoped ? stringField(entry, "scope", 400) : "";
    const exclude = scoped ? stringField(entry, "exclude", 400) : "";
    kept.push({
      description,
      keywords: stringList(entry.keywords, maxKeywords),
      ...(scope || exclude ? { routing: { ...(scope ? { scope } : {}), ...(exclude ? { exclude } : {}) } } : {}),
      rationale: stringField(entry, "rationale", 400),
      evidence
    });
    if (kept.length >= maxDrafts) break;
  }
  return kept;
}
