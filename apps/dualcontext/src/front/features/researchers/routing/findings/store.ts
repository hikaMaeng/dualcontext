import type { FindingStatus, RoutingFinding } from "dualcontext_domain/common";
import { SliceModel } from "../kit/slice";
import type { Status, StoreContext } from "../store/context";
import { findingInput, sortFindings } from "./model";

export type FindingsState = { items: RoutingFinding[]; status: Status; writeFailed: boolean };

/**
 * 분석 기록: 이 조사원을 대상으로 한 기록(에이전트 세션 · 스크립트 · 작성자가 올린 것). 작성자에게 보이는 자료이며 설명을 바꾸지 않는다.
 */
export class FindingsModel extends SliceModel<FindingsState> {
  constructor(private readonly ctx: StoreContext) {
    super({ items: [], status: "idle", writeFailed: false });
  }

  async load(): Promise<void> {
    const id = this.ctx.draft().id;
    if (id === null) return;
    this.mutate((s) => void (s.status = "running"));
    try {
      const items = await this.ctx.api.listFindings(id);
      this.mutate((s) => {
        s.items = sortFindings(items);
        s.status = "done";
      });
    } catch {
      this.mutate((s) => void (s.status = "failed"));
    }
  }

  async add(observation: string, author: string): Promise<boolean> {
    const draft = this.ctx.draft();
    if (draft.id === null || observation.trim() === "") return false;
    try {
      const created = await this.ctx.api.createFinding(findingInput(draft, observation, author));
      this.mutate((s) => {
        s.items = sortFindings([created, ...s.items]);
        s.writeFailed = false;
      });
      return true;
    } catch {
      this.mutate((s) => void (s.writeFailed = true));
      return false;
    }
  }

  async setStatus(id: number, status: FindingStatus): Promise<void> {
    try {
      const saved = await this.ctx.api.updateFinding(id, { status });
      this.mutate((s) => {
        s.items = sortFindings(s.items.map((item) => (item.id === id ? saved : item)));
        s.writeFailed = false;
      });
    } catch {
      this.mutate((s) => void (s.writeFailed = true));
    }
  }
}
