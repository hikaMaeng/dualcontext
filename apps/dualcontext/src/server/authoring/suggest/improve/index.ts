// 개선 제안(mode=improve): 끝난 점검 기록(CheckRunner.get, 담당 E)의 조정용 질의만 진단하고, 문구로 고칠 진단은 모델 한 번으로 제안을 받는다.
// 자료 0 은 문구 문제가 아니라 모델 없이 note(데이터 · 청킹 · 자료 minScore 점검)만 붙인다. 저장하지 않는다.
// 프롬프트에는 조사원 데이터의 표본(improve/data)을 인용 블록으로 넣고, 데이터가 다루는 주제를 제외하려는 제안에는 dataConflict 경고를 붙인다(improve/conflict).
import type { DataProfile, ImprovementSuggestion, ResearcherDraft } from "dualcontext_domain/common";
import type { Deps } from "../../../augment/index.js";
import type { DatasetContext } from "../../../datasets/types.js";
import type { ProfilePorts } from "../../profile/index.js";
import { withUsage } from "../../../tokens/scope/index.js";
import { askModel } from "../../quote/index.js";
import type { CheckRunner } from "../../check/index.js";
import { dataConflictTerms } from "./conflict.js";
import { improveSamples } from "./data.js";
import { diagnoseTune } from "./diagnose.js";
import { improvementNotes } from "./notes.js";
import { askedDiagnoses, improvePrompt, parseImprove } from "./prompt.js";

/** 점검 기록이 없다(404). */
export class CheckNotFound extends Error {}
/** 점검이 아직 끝나지 않았거나 결과가 없다(409). */
export class CheckNotReady extends Error {}

export async function suggestImprovements(
  deps: Deps,
  checks: CheckRunner,
  checkId: number,
  draft: ResearcherDraft,
  profile: DataProfile | undefined,
  datasets: DatasetContext,
  ports: ProfilePorts = {}
): Promise<ImprovementSuggestion[]> {
  const check = await checks.get(checkId);
  if (!check) throw new CheckNotFound(`check ${checkId} not found`);
  if (check.status !== "done" || !check.result) throw new CheckNotReady(`check ${checkId} is ${check.status}`);
  const diagnosed = diagnoseTune(check.result);
  const improvements: ImprovementSuggestion[] = [];
  if (diagnosed.some((entry) => askedDiagnoses.includes(entry.diagnosis))) {
    const samples = await improveSamples(datasets, draft, profile, ports);
    const { prompt, table, diagnoses } = improvePrompt(checkId, draft, diagnosed, samples);
    const chat = (text: string) => withUsage({ stage: "authoring", researcher: draft.name }, () => deps.model.chat(text));
    const asked = await askModel("improve", "improvements", chat, prompt, (answer) => parseImprove(answer, table, diagnoses, diagnosed, improvementNotes));
    for (const suggestion of asked) {
      const terms = dataConflictTerms(suggestion.proposal, samples);
      improvements.push(terms.length > 0 ? { ...suggestion, dataConflict: { terms } } : suggestion);
    }
  }
  const noMaterial = diagnosed.filter((entry) => entry.diagnosis === "no-material");
  if (noMaterial.length > 0) {
    improvements.push({
      diagnosis: "no-material",
      queries: noMaterial.map((entry) => entry.row.query.text),
      proposal: { note: improvementNotes["no-material"] as string },
      evidence: noMaterial.map((entry) => ({ kind: "run", ref: `check:${checkId}/row:${entry.index}`, excerpt: entry.row.query.text }))
    });
  }
  return improvements;
}
