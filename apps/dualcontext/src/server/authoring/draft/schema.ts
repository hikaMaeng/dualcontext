import { z } from "zod";
import { stageSchema } from "../../routing/config/schema.js";

/** 요청 본문의 조사원 초안(ResearcherDraft). 폼 상태 그대로라 config 는 타입별 검증을 하지 않는다(점검은 저장하지 않는다). */
export const draftSchema = z.object({
  id: z.number().int().nullable(),
  name: z.string(),
  description: z.string().default(""),
  keywords: z.array(z.string()).default([]),
  type: z.enum(["duckduckgo", "pgvector", "folder", "codebase", "crawler"]),
  config: z.record(z.string(), z.unknown()).default({}),
  groupId: z.number().int(),
  enabled: z.boolean().default(true),
  router: stageSchema.nullable().default(null),
  routing: z
    .object({ embeddingText: z.string().optional(), scope: z.string().optional(), exclude: z.string().optional(), examples: z.array(z.string()).max(50).optional() })
    .nullable()
    .optional()
});
