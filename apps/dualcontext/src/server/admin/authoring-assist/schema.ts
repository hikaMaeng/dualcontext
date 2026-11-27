// 작성 지원 요청 본문 검증. 초안은 폼 상태 그대로라 config 는 느슨하게(객체) 받고, 라우터 단계는 저장 스키마(stageSchema)와 같게 본다.
import { z } from "zod";
import { draftSchema } from "../../authoring/draft/index.js";

const evidence = z.object({ kind: z.enum(["chunk", "title", "symbol", "readme", "finding", "run"]), ref: z.string().max(2000), excerpt: z.string().max(2000) });

// 초안 스키마는 점검 · 미리보기와 하나다(authoring/draft/schema.ts): 이름이 빈 새 초안도 받는다.
export { draftSchema };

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
