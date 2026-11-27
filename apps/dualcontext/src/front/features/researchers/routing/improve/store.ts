import type { ImprovementSuggestion } from "dualcontext_domain/common";
import { SliceModel } from "../kit/slice";
import type { Status, StoreContext } from "../store/context";
import { applyProposal, verifyWorsened, type MetricKey, type MetricsSet } from "./model";

export type Measure = { status: Status; before: MetricsSet | null; after: MetricsSet | null; worsened: MetricKey[] };

export type ImproveState = {
  /** 제안을 받은 점검 id(제안은 그 점검의 조정용 질의만 보고 만든다). */
  checkId: number | null;
  improvements: ImprovementSuggestion[];
  status: Status;
  /** 제안 순번 → 재측정 결과. 새 제안을 받으면 비운다. */
  measures: Record<number, Measure>;
  /** 폼에 반영한 제안 순번. */
  applied: number[];
};

/**
 * 4단계 개선: 점검 결과로 진단별 제안을 받고, 제안을 적용한 초안과 지금 초안을 같은 질의 세트로 임베딩 단계에서 다시 재 전/후를 보인다.
 * 확인용 질의에서 나빠지면 표시한다. 자동 저장하지 않는다(반영은 폼에만, 저장은 작성자가).
 */
export class ImproveModel extends SliceModel<ImproveState> {
  constructor(private readonly ctx: StoreContext) {
    super({ checkId: null, improvements: [], status: "idle", measures: {}, applied: [] });
  }

  async suggest(checkId: number): Promise<void> {
    this.mutate((s) => {
      s.status = "running";
      s.checkId = checkId;
    });
    try {
      const { improvements } = await this.ctx.api.suggest({ mode: "improve", draft: this.ctx.draft(), checkId });
      this.mutate((s) => {
        s.improvements = improvements;
        s.measures = {};
        s.applied = [];
        s.status = "done";
      });
    } catch {
      this.mutate((s) => void (s.status = "failed"));
    }
  }

  /** 제안 하나를 재측정한다(지금 초안 · 적용 초안을 같은 세트로 동시에). */
  async measure(index: number): Promise<void> {
    const suggestion = this.value.improvements[index];
    if (!suggestion) return;
    this.mutate((s) => void (s.measures[index] = { status: "running", before: null, after: null, worsened: [] }));
    const draft = this.ctx.draft();
    const queries = this.ctx.queryInputs();
    try {
      const [before, after] = await Promise.all([
        this.ctx.api.embeddingCheck({ draft, queries }),
        this.ctx.api.embeddingCheck({ draft: applyProposal(draft, suggestion.proposal), queries })
      ]);
      this.mutate((s) => void (s.measures[index] = { status: "done", before: before.metrics, after: after.metrics, worsened: verifyWorsened(before.metrics, after.metrics) }));
    } catch {
      this.mutate((s) => void (s.measures[index] = { status: "failed", before: null, after: null, worsened: [] }));
    }
  }

  markApplied(index: number): void {
    if (!this.value.applied.includes(index)) this.mutate((s) => void s.applied.push(index));
  }
}
