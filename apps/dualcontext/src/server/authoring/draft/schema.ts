import { z } from "zod";
import { stageSchema } from "../../routing/config/schema.js";

/**
 * 요청 본문의 조사원 초안(ResearcherDraft). 점검(admin/authoring) · 작성 지원(admin/authoring-assist) · 미리보기(admin/router)가 이 하나를 쓴다.
 * 폼 상태 그대로라 이름이 빈 새 초안도 받는다(저장 검증은 /researchers 가 한다). config 는 타입별 검증을 하지 않는다(저장하지 않는다).
 * 키워드는 앞뒤 공백을 지우고 빈 것을 버린다(폼의 빈 입력 칸이 400 이 되지 않게).
 */
export const draftSchema = z.object({
  id: z.number().int().nullable(),
  name: z.string().trim().max(200),
  description: z.string().max(20_000).default(""),
  keywords: z
    .array(z.string().max(200))
    .max(200)
    .default([])
    .transform((keywords) => keywords.map((keyword) => keyword.trim()).filter((keyword) => keyword !== "")),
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
