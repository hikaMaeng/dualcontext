// 데이터셋 관리 API 의 입력 검사(담당 D). 계약: dualcontext_domain 의 dataset/api.ts (DatasetInput · DatasetSearchRequest · DatasetProbeRequest · DatasetBuildRequest).
import { z } from "zod";
import { datasetSemanticLimits, maxIndexedDimensions } from "dualcontext_domain/common";

const identifier = z.string().regex(/^[a-z_][a-z0-9_]*$/);
const relativePath = z.string().trim().min(1).max(1024).refine((value) => !value.split(/[\\/]/).includes(".."), "path must not contain ..");
/** 허깅페이스 URL 경로에 들어가는 값: `/` 로 나눈 조각에 `.` · `..` 가 있으면 URL 정규화로 다른 API 경로가 된다(L2). HF 클라이언트(encodePath)도 같은 것을 막는다. */
const noDotSegments = (value: string) => !value.split("/").some((part) => part === "." || part === "..");
const hfPathValue = z.string().trim().min(1).refine(noDotSegments, "must not contain . or .. path segments");

const source = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("upload"), uploadId: z.string().regex(/^[a-f0-9]{32}$/), files: z.array(z.string().min(1).max(512)).min(1).max(20_000) }),
  z.object({
    kind: z.literal("huggingface"),
    repo: z.string().regex(/^[A-Za-z0-9][\w.-]*\/[\w.-]+$/).refine(noDotSegments, "must not contain . or .. path segments"),
    config: hfPathValue.default("default"),
    split: hfPathValue,
    maxRows: z.number().int().min(1).nullable(),
    revision: z.string().trim().min(1).max(100).refine((value) => value !== "." && value !== "..", "revision must not be . or ..").optional()
  }),
  z.object({ kind: z.literal("folder"), path: relativePath, include: z.array(z.string().min(1)).default([]), exclude: z.array(z.string().min(1)).default([]) }),
  z.object({ kind: z.literal("table"), table: identifier, idColumn: z.boolean().optional() })
]);

const mapping = z.object({ title: z.string(), body: z.string(), embedText: z.string(), sourceId: z.string() });

/** 의미 청킹 설정(semantic). 생략 가능(옛 설정 호환, 없으면 datasetSemanticDefaults). 범위는 datasetSemanticLimits. */
const semanticChunking = z.object({
  breakpointPercentile: z.number().int().min(datasetSemanticLimits.percentile.min).max(datasetSemanticLimits.percentile.max),
  windowSentences: z.number().int().min(datasetSemanticLimits.window.min).max(datasetSemanticLimits.window.max)
});

const chunking = z
  .object({
    method: z.enum(["none", "token", "recursive", "markdown", "semantic"]),
    maxTokens: z.number().int().min(16).max(32_768),
    overlapTokens: z.number().int().min(0),
    minTokens: z.number().int().min(0),
    headingPrefix: z.boolean(),
    stripFrontMatter: z.boolean(),
    tokenizer: z.discriminatedUnion("kind", [z.object({ kind: z.literal("builtin") }), z.object({ kind: z.literal("huggingface"), model: z.string().regex(/^[A-Za-z0-9][\w.-]*\/[\w.-]+$/) })]),
    semantic: semanticChunking.optional()
  })
  .refine((value) => value.overlapTokens < value.maxTokens, { message: "overlapTokens must be smaller than maxTokens", path: ["overlapTokens"] })
  .refine((value) => value.minTokens <= value.maxTokens, { message: "minTokens must not exceed maxTokens", path: ["minTokens"] });

const embedding = z.object({
  model: z.string().trim().max(300),
  dimensions: z.number().int().min(1).max(16_000).nullable(),
  mrlDimensions: z.number().int().min(1).max(maxIndexedDimensions).nullable(),
  documentPrefix: z.string().max(500).default(""),
  queryPrefix: z.string().max(500).default(""),
  inputLimit: z.number().int().min(1).nullable().default(null)
});

const limits = z.object({ maxFileBytes: z.number().int().min(1), maxChunks: z.number().int().min(1), maxFolderFiles: z.number().int().min(1) }).partial();

export const datasetInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(4000).default(""),
  source,
  mapping: mapping.nullable(),
  chunking,
  embedding,
  limits: limits.optional(),
  license: z.string().max(200).nullable().optional()
});

export const datasetSearchSchema = z.object({
  query: z.string().trim().min(1).max(4000),
  topK: z.number().int().min(1).max(50).optional(),
  perDoc: z.number().int().min(1).max(50).optional(),
  minScore: z.number().min(0).max(1).optional(),
  identifierSearch: z.boolean().optional()
});

export const datasetProbeSchema = z.object({ model: z.string().trim().max(300), documentPrefix: z.string().max(500).optional() });

export const datasetBuildSchema = z.object({ resync: z.boolean().optional() }).default({});
