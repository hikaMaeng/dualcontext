// 라우팅 작성 지원 요청 본문 검증. 모양의 정본은 dualcontext_domain 의 authoring/api.ts 다.
import { z } from "zod";
import { maxCheckRepeats } from "dualcontext_domain/common";
import { draftSchema } from "../../authoring/draft/index.js";

const id = z.number().int();
const kind = z.enum(["positive", "neighbor", "unrelated", "real", "imported", "manual", "log"]);
const purpose = z.enum(["tune", "verify"]);
const expect = z.enum(["select", "avoid"]);
const text = z.string().trim().min(1).max(2000);
const source = z
  .object({
    generator: z.enum(["llm", "manual", "import", "log"]).optional(),
    evidence: z.array(z.object({ kind: z.enum(["chunk", "title", "symbol", "readme", "finding", "run"]), ref: z.string(), excerpt: z.string() })).optional(),
    runId: id.optional(),
    planItem: z.boolean().optional(),
    set: z.string().optional()
  })
  .default({});

const queryInput = z.object({ researcherId: id.nullable(), text, kind, purpose: purpose.default("tune"), expect, expectedOthers: z.array(id).default([]), source });
/** 질의 세트 상한(요청 하나). */
const queries = z.array(queryInput).max(1000);

export const queryInputs = z.union([queryInput, queries]);
export const queryPatch = z.object({ text: text.optional(), purpose: purpose.optional(), expect: expect.optional(), expectedOthers: z.array(id).optional() });

export const lintRequest = z.object({ draft: draftSchema });
export const embeddingCheckRequest = z.object({ draft: draftSchema, queries: queries.optional() });
export const checkRequest = z.object({
  draft: draftSchema,
  queries: queries.optional(),
  stages: z.array(z.enum(["embedding", "llm", "collect"])).min(1),
  repeats: z.number().int().min(1).max(maxCheckRepeats).optional(),
  compareBaseline: z.boolean().optional()
});

const routeEvalEntry = z.object({ set: z.string(), query: z.string().trim().min(1), topics: z.array(z.array(z.string())), allowed: z.array(z.string()).default([]), id: z.number().optional() });
export const importRequest = z.union([
  z.object({ researcherId: id.nullable(), set: z.string().trim().min(1), format: z.literal("route-eval-set"), entries: z.array(routeEvalEntry).max(5000) }),
  z.object({ researcherId: id.nullable(), set: z.string().trim().min(1), items: z.array(z.object({ text, expect, purpose: purpose.optional(), expectedOthers: z.array(id).optional() })).max(5000) })
]);

export const runLabel = z.object({ runId: id, researcherId: id, expect, purpose: purpose.optional(), query: z.string().trim().min(1).max(2000).optional() });

const targetKind = z.enum(["researcher", "group", "router"]);
const status = z.enum(["open", "applied", "disproved"]);
const evidence = z.object({ runIds: z.array(id).default([]), queries: z.array(z.string()).default([]), reports: z.array(z.string()).default([]) });
export const findingInput = z.object({
  target: z.object({ kind: targetKind, id }),
  observation: z.string().trim().min(1).max(10000),
  evidence: evidence.default({ runIds: [], queries: [], reports: [] }),
  settings: z.record(z.string(), z.unknown()).nullable().default(null),
  author: z.string().default(""),
  status: status.default("open")
});
export const findingPatch = z.object({ observation: z.string().trim().min(1).max(10000).optional(), evidence: evidence.optional(), status: status.optional(), author: z.string().optional() });
export const findingsFilter = z.object({ targetKind: targetKind.optional(), targetId: z.coerce.number().int().optional(), status: status.optional() });
