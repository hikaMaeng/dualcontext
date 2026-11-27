// 개선 제안(mode=improve): 끝난 점검 기록(CheckRunner.get, 담당 E)의 조정용 질의만 진단하고, 문구로 고칠 진단은 모델 한 번으로 제안을 받는다.
// 자료 0 은 문구 문제가 아니라 모델 없이 note(데이터 · 청킹 · 자료 minScore 점검)만 붙인다. 저장하지 않는다.
import type { DataProfile, ImprovementSuggestion, ResearcherDraft } from "dualcontext_domain/common";
import type { Deps } from "../../../augment/index.js";
import { withUsage } from "../../../tokens/scope/index.js";
import { askModel } from "../../quote/index.js";
import type { CheckRunner } from "../../check/index.js";
import { diagnoseTune } from "./diagnose.js";
import { improvementNotes } from "./notes.js";
import { askedDiagnoses, improvePrompt, parseImprove } from "./prompt.js";

/** 점검 기록이 없다(404). */
export class CheckNotFound extends Error {}
/** 점검이 아직 끝나지 않았거나 결과가 없다(409). */
export class CheckNotReady extends Error {}

export async function suggestImprovements(deps: Deps, checks: CheckRunner, checkId: number, draft: ResearcherDraft, profile: DataProfile | undefined): Promise<ImprovementSuggestion[]> {
  const check = await checks.get(checkId);
  if (!check) throw new CheckNotFound(`check ${checkId} not found`);
  if (check.status !== "done" || !check.result) throw new CheckNotReady(`check ${checkId} is ${check.status}`);
  const diagnosed = diagnoseTune(check.result);
  const improvements: ImprovementSuggestion[] = [];
  if (diagnosed.some((entry) => askedDiagnoses.includes(entry.diagnosis))) {
    const { prompt, table, diagnoses } = improvePrompt(checkId, draft, diagnosed, profile);
    const chat = (text: string) => withUsage({ stage: "authoring", researcher: draft.name }, () => deps.model.chat(text));
    improvements.push(...(await askModel("improve", "improvements", chat, prompt, (answer) => parseImprove(answer, table, diagnoses, diagnosed, improvementNotes))));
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
