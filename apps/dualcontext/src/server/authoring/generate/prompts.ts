// 질의 생성 프롬프트와 응답 해석. 표본 · 이웃 설명은 인용 자료로만 싣는다(quote). 근거 번호표가 없거나 표에 없는 항목, 표본을 베낀 항목은 버린다.
import type { Evidence, NeighborComparison, Researcher } from "dualcontext_domain/common";
import { isRecord, labelEvidence, listFromModel, quoteBlock, quoteRule, resolveEvidence, stringField, type EvidenceTable } from "../quote/index.js";
import { copiesSource } from "./select.js";

/** 질의 글 상한(문자). */
export const queryChars = 300;

export type GroundSample = { evidence: Evidence; text: string };

export function positivePrompt(draft: { name: string; description: string }, samples: GroundSample[], count: number): { prompt: string; table: EvidenceTable } {
  const { table, labels } = labelEvidence("S", samples.map((sample) => sample.evidence));
  const prompt = [
    `너는 검색 라우팅 점검용 질문을 만드는 사람이다. 아래 표본 하나하나는 조사원 「${draft.name}」이 가진 자료다.`,
    `표본이 답할 수 있는 사용자 질문을 ${count}개 만들어라. 질문마다 그 답이 들어 있는 표본 번호표를 근거로 1개 이상 적는다.`,
    "표본 문장을 그대로 옮기지 말고, 실제 사용자가 묻듯 구어체 · 우회 표현 · 다른 낱말을 섞는다. 표본에 없는 사실을 묻지 않는다.",
    quoteRule,
    quoteBlock("samples", samples.map((sample, index) => ({ label: labels[index] as string, text: sample.text }))),
    '출력은 JSON 하나만: {"queries":[{"text":"질문","evidence":["S1"]}]}'
  ].join("\n\n");
  return { prompt, table };
}

/** 양성 응답 → 질문과 근거. 근거 없음 · 베낌 · 빈 글은 버린다. */
export function parsePositive(text: string, table: EvidenceTable, samples: GroundSample[]): { text: string; evidence: Evidence[] }[] {
  const byRef = new Map(samples.map((sample) => [`${sample.evidence.kind}:${sample.evidence.ref}`, sample.text]));
  const kept: { text: string; evidence: Evidence[] }[] = [];
  for (const entry of listFromModel("generate", text, "queries")) {
    if (!isRecord(entry)) continue;
    const query = stringField(entry, "text", queryChars);
    const evidence = resolveEvidence(entry.evidence, table);
    if (query === "" || evidence.length === 0) continue;
    const sources = evidence.map((item) => byRef.get(`${item.kind}:${item.ref}`) ?? item.excerpt);
    if (copiesSource(query, sources)) continue;
    kept.push({ text: query, evidence });
  }
  return kept;
}

export function neighborPrompt(draft: { name: string; description: string }, neighbors: Researcher[], count: number): { prompt: string; labels: Map<string, Researcher> } {
  const labels = new Map(neighbors.map((neighbor, index) => [`N${index + 1}`, neighbor]));
  const prompt = [
    "너는 검색 라우팅 점검용 질문을 만드는 사람이다.",
    `대상 조사원(target)이 아니라 이웃 조사원(neighbors)이 맡아야 할 사용자 질문을 ${count}개 만들어라. 질문마다 그 질문을 맡을 이웃 번호표를 하나 적는다.`,
    "대상 조사원의 범위와 겹치는 질문은 만들지 않는다.",
    quoteRule,
    quoteBlock("target", [{ label: "T", text: `${draft.name}\n${draft.description}` }]),
    quoteBlock("neighbors", neighbors.map((neighbor, index) => ({ label: `N${index + 1}`, text: `${neighbor.name}\n${neighbor.description}\n${neighbor.keywords.join(", ")}` }))),
    '출력은 JSON 하나만: {"queries":[{"text":"질문","neighbor":"N1"}]}'
  ].join("\n\n");
  return { prompt, labels };
}

/** 이웃 응답 → 질문과 맡을 이웃. 번호표가 표에 없으면 버린다. 근거는 이웃 조사원(kind title, ref `researcher:<id>`). */
export function parseNeighbor(text: string, labels: Map<string, Researcher>): { text: string; neighbor: Researcher; evidence: Evidence[] }[] {
  const kept: { text: string; neighbor: Researcher; evidence: Evidence[] }[] = [];
  for (const entry of listFromModel("generate", text, "queries")) {
    if (!isRecord(entry)) continue;
    const query = stringField(entry, "text", queryChars);
    const neighbor = typeof entry.neighbor === "string" ? labels.get(entry.neighbor.trim().toUpperCase()) : undefined;
    if (query === "" || !neighbor) continue;
    kept.push({ text: query, neighbor, evidence: [{ kind: "title", ref: `researcher:${neighbor.id}`, excerpt: neighbor.name }] });
  }
  return kept;
}

/** 이웃 대조 결과의 id 순서대로 조사원을 찾는다(목록에 없는 id 는 뺀다). */
export const neighborResearchers = (comparison: NeighborComparison, researchers: Researcher[]) =>
  comparison.neighbors.map((entry) => researchers.find((researcher) => researcher.id === entry.id)).filter((researcher): researcher is Researcher => researcher !== undefined);
