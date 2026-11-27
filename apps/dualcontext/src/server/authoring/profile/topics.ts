// 표본 → 주제(모델 호출 한 번). 표본은 인용 자료로만 싣고, 주제마다 근거 번호표를 받아 표본 근거로 바꾼다. 근거 없는 주제는 버린다.
import type { DataProfile } from "dualcontext_domain/common";
import { clip, isRecord, labelEvidence, listFromModel, quoteBlock, quoteRule, resolveEvidence, stringField } from "../quote/index.js";
import type { Sample } from "./sources/index.js";

export const maxTopics = 8;

export function topicsPrompt(samples: Sample[]): { prompt: string; table: ReturnType<typeof labelEvidence>["table"] } {
  const { table, labels } = labelEvidence("S", samples.map((sample) => sample.evidence));
  const prompt = [
    "너는 데이터 묶음의 주제를 요약하는 분석가다. 아래 표본이 다루는 주제를 짧은 명사구로 최대 " + maxTopics + "개 뽑아라.",
    "주제마다 그 주제가 나타난 표본 번호표를 1개 이상 근거로 적는다.",
    quoteRule,
    quoteBlock("samples", samples.map((sample, index) => ({ label: labels[index] as string, text: sample.title ? `${sample.title}\n${sample.text}` : sample.text }))),
    '출력은 JSON 하나만: {"topics":[{"label":"주제","evidence":["S1"]}]}'
  ].join("\n\n");
  return { prompt, table };
}

/** 응답 해석: 모양이 틀리면 AuthoringModelFormatError, 항목은 label 이 있고 근거가 1개 이상인 것만. */
export function parseTopics(text: string, table: ReturnType<typeof labelEvidence>["table"]): DataProfile["topics"] {
  const topics: DataProfile["topics"] = [];
  const seen = new Set<string>();
  for (const entry of listFromModel("profile", text, "topics")) {
    if (!isRecord(entry)) continue;
    const label = stringField(entry, "label", 80);
    const evidence = resolveEvidence(entry.evidence, table);
    if (label === "" || evidence.length === 0 || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    topics.push({ label: clip(label, 80), evidence });
    if (topics.length >= maxTopics) break;
  }
  return topics;
}
