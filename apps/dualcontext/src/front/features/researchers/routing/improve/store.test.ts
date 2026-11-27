/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { EmbeddingCheckRequest, SuggestRequest } from "dualcontext_domain/common";
import { context, fakeApi, manualTimers, metrics } from "../store/fake";
import { ImproveModel } from "./store";

test("개선 제안은 점검 id 로 받고, 재측정은 지금 초안과 적용 초안을 같은 세트로 재 확인용 악화를 표시한다", async () => {
  const requests: SuggestRequest[] = [];
  const measured: string[] = [];
  const api = fakeApi({
    suggest: async (request: SuggestRequest) => {
      requests.push(request);
      return { drafts: [], improvements: [{ diagnosis: "below-min-score", queries: ["q"], proposal: { description: "넓힌 설명" }, evidence: [{ kind: "run", ref: "36", excerpt: "" }] }] };
    },
    embeddingCheck: async (request: EmbeddingCheckRequest) => {
      measured.push(request.draft.description);
      const widened = request.draft.description === "넓힌 설명";
      const m = (positive: number) => metrics({ queries: 2, positiveSelectRate: positive });
      return { rows: [], metrics: { all: m(widened ? 1 : 0.5), tune: m(widened ? 1 : 0.5), verify: m(widened ? 0.5 : 1) }, baseline: null, ms: 1 };
    }
  });
  const model = new ImproveModel(context(api, manualTimers()));
  await model.suggest(12);
  assert.equal(requests[0].mode, "improve");
  assert.equal(requests[0].checkId, 12);
  await model.measure(0);
  assert.deepEqual(measured.sort(), ["넓힌 설명", "법령 조문 해석"].sort());
  assert.deepEqual(model.value.measures[0].worsened, ["positiveSelectRate"]);
  model.markApplied(0);
  model.markApplied(0);
  assert.deepEqual(model.value.applied, [0]);
});
