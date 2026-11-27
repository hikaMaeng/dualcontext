// 조사원 타입 → 표본 출처. 새 타입은 sources/<출처>/ 를 더하고 여기 switch 에 한 줄을 추가한다(빠지면 타입 검사가 실패한다).
// 웹 검색(duckduckgo)은 미리 가진 데이터가 없어 건너뛴다(skipped: unsupported-type).
import type { ResearcherDraft } from "dualcontext_domain/common";
import { sampleCodebase } from "./codebase/index.js";
import { sampleCrawler } from "./crawler/index.js";
import { sampleDataset } from "./dataset/index.js";
import { sampleFolder } from "./folder/index.js";
import { sampleTable } from "./table/index.js";
import type { SampleSet, SourceContext } from "./types.js";

export function sampleDraft(ctx: SourceContext, draft: ResearcherDraft, n: number): Promise<SampleSet> {
  switch (draft.type) {
    case "duckduckgo":
      return Promise.resolve({ source: "none", samples: [], titles: [], skipped: "unsupported-type" });
    case "pgvector": {
      const datasetId = Number(draft.config.datasetId);
      return Number.isInteger(datasetId) && datasetId > 0 ? sampleDataset(ctx, datasetId, n) : sampleTable(ctx, draft.config, n);
    }
    case "crawler":
      return sampleCrawler(ctx, draft.id, n);
    case "folder":
      return sampleFolder(ctx.datasets.dataDir, draft.config, n);
    case "codebase":
      return sampleCodebase(ctx.datasets.dataDir, draft.config, n);
  }
}

export type { Sample, SampleSet, SourceContext } from "./types.js";
