// 작성 지원 요청 본문 검증. 초안은 폼 상태 그대로라 config 는 느슨하게(객체) 받고, 라우터 단계는 저장 스키마(stageSchema)와 같게 본다.
import { z } from "zod";
import { stageSchema } from "../../routing/config/schema.js";

const evidence = z.object({ kind: z.enum(["chunk", "title", "symbol", "readme", "finding", "run"]), ref: z.string().max(2000), excerpt: z.string().max(2000) });

export const draftSchema = z.object({
  id: z.number().int().nullable(),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(20_000).default(""),
  keywords: z.array(z.string().trim().min(1).max(200)).max(200).default([]),
  type: z.enum(["duckduckgo", "pgvector", "folder", "codebase", "crawler"]),
  config: z.record(z.string(), z.unknown()).default({}),
  groupId: z.number().int().min(1),
  enabled: z.boolean().default(true),
  router: stageSchema.nullable().default(null),
  routing: z
    .object({ embeddingText: z.string().optional(), scope: z.string().optional(), exclude: z.string().optional(), examples: z.array(z.string()).max(50).optional() })
    .nullable()
    .optional()
});

/** 클라이언트가 이전 /authoring/profile 응답을 그대로 돌려보낸 것. 근거 표본은 이 안의 것만 쓸 수 있다. */
export const profileSchema = z.object({
  source: z.enum(["chunks", "titles", "symbols", "none"]),
  topics: z.array(z.object({ label: z.string().max(200), evidence: z.array(evidence).max(50) })).max(20),
  terms: z.array(z.object({ term: z.string().max(200), count: z.number() })).max(100),
  titles: z.array(z.string().max(2000)).max(100),
  languages: z.array(z.object({ code: z.string().max(20), share: z.number() })).max(20),
  period: z.object({ from: z.string(), to: z.string() }).nullable(),
  samples: z.array(evidence).max(50),
  skipped: z.enum(["no-data", "unsupported-type"]).nullable()
});

export const profileRequest = z.object({ draft: draftSchema, sampleSize: z.number().int().min(1).max(50).optional() });
export const neighborsRequest = z.object({ draft: draftSchema, limit: z.number().int().min(1).max(20).default(5) });
export const suggestRequest = z.object({ mode: z.enum(["draft", "improve"]), draft: draftSchema, profile: profileSchema.optional(), checkId: z.number().int().min(1).optional() });
export const generateRequest = z.object({
  draft: draftSchema,
  profile: profileSchema.optional(),
  positive: z.number().int().min(0).max(20),
  neighbor: z.number().int().min(0).max(20),
  verifyShare: z.number().min(0).max(1).optional()
});
export const statsQuery = z.object({ researcherId: z.coerce.number().int().min(1), runs: z.coerce.number().int().min(1).max(500).default(200) });
