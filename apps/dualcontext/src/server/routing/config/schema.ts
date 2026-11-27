import { z } from "zod";

const onError = z.enum(["skip", "keyword", "none"]);
const base = { parts: z.boolean(), onError };
const topK = z.number().int().min(1).max(20);

// R4 옵션(text · examples · scope)은 생략 가능하고 생략하면 지금과 같다. 저장된 옛 단계는 이 필드가 없으므로 그대로 읽힌다.
const step = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("embedding"),
    topK,
    minScore: z.number().min(0).max(1),
    margin: z.number().min(0).max(1),
    text: z.enum(["combined", "embedding-text"]).optional(),
    examples: z.boolean().optional(),
    ...base
  }),
  z.object({ type: z.literal("keyword"), topK, ...base }),
  z.object({ type: z.literal("llm"), topK, prompt: z.string().min(1), showScores: z.boolean(), allowNone: z.boolean(), scope: z.boolean().optional(), ...base })
]);

const stage = z.object({ steps: z.array(step).min(1).max(6) });

/** 단계(stage) 하나의 검증 스키마. 조사원의 개별 라우터도 같은 모양이다. */
export const stageSchema = stage;

/** 라우터 공통 설정(질의 분해 + 프로시저 단계)의 검증 스키마. 저장할 때와 읽을 때 같은 것을 쓴다. 조사원 선택 파이프라인은 라우터 인스턴스(routers 테이블)가 따로 가진다. */
export const routerConfigSchema = z.object({
  split: z.object({
    method: z.enum(["none", "heuristic", "llm"]),
    maxParts: z.number().int().min(2).max(8),
    minChars: z.number().int().min(1).max(100),
    partTopK: z.number().int().min(1).max(5),
    prompt: z.string().min(1)
  }),
  procedure: stage
});
