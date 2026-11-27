// 데이터셋 출처 · 매핑 · 청킹 요청의 입력 검사(zod). 계약 타입은 dualcontext_domain 의 dataset/types.ts · api.ts 이며 이 스키마는 그 모양을 받는다.
// 데이터셋 저장(담당 D)도 같은 출처 · 매핑 · 청킹 스키마를 가져다 쓸 수 있다.
import { z } from "zod";
import { datasetSemanticLimits } from "dualcontext_domain/common";

const uploadSource = z.object({
  kind: z.literal("upload"),
  uploadId: z.string().regex(/^[a-f0-9]{32}$/),
  /** 빈 배열 = 업로드의 파일 전부. */
  files: z.array(z.string().min(1).max(300)).max(2_000).default([])
});

const huggingFaceSource = z.object({
  kind: z.literal("huggingface"),
  repo: z.string().regex(/^[A-Za-z0-9][\w.-]*\/[\w.-]+$/),
  config: z.string().max(200).default("default"),
  split: z.string().min(1).max(200),
  maxRows: z.number().int().positive().nullable().default(null),
  revision: z
    .string()
    .regex(/^[\w.-]{1,100}$/)
    .optional()
});

const folderSource = z.object({
  kind: z.literal("folder"),
  path: z.string().min(1).max(1_000),
  include: z.array(z.string().max(300)).max(50).default([]),
  exclude: z.array(z.string().max(300)).max(50).default([])
});

const tableSource = z.object({ kind: z.literal("table"), table: z.string().min(1).max(63) });

export const datasetSourceSchema = z.discriminatedUnion("kind", [uploadSource, huggingFaceSource, folderSource, tableSource]);

const template = z.string().max(2_000);
export const datasetMappingSchema = z.object({ title: template, body: template, embedText: template, sourceId: template });

/** 의미 청킹 설정(semantic). 생략 가능(옛 설정 호환, 없으면 datasetSemanticDefaults). 범위는 datasetSemanticLimits. */
const semanticChunking = z.object({
  breakpointPercentile: z.number().int().min(datasetSemanticLimits.percentile.min).max(datasetSemanticLimits.percentile.max),
  windowSentences: z.number().int().min(datasetSemanticLimits.window.min).max(datasetSemanticLimits.window.max)
});

export const datasetChunkingSchema = z.object({
  method: z.enum(["none", "token", "recursive", "markdown", "semantic"]),
  maxTokens: z.number().int().min(1).max(32_768),
  overlapTokens: z.number().int().min(0),
  minTokens: z.number().int().min(0),
  headingPrefix: z.boolean(),
  stripFrontMatter: z.boolean(),
  tokenizer: z.discriminatedUnion("kind", [z.object({ kind: z.literal("builtin") }), z.object({ kind: z.literal("huggingface"), model: z.string().regex(/^[A-Za-z0-9][\w.-]*\/[\w.-]+$/) })]),
  semantic: semanticChunking.optional()
});

export const datasetPreviewSchema = z.object({
  source: datasetSourceSchema,
  mapping: datasetMappingSchema.nullable().optional(),
  chunking: datasetChunkingSchema.optional(),
  /** model 은 계약(DatasetPreviewRequest)에 없는 선택 값: 주면 「근사치」 판단에 쓴다(없으면 내장 토크나이저는 근사치로 본다). */
  embedding: z
    .object({
      documentPrefix: z.string().max(2_000).default(""),
      inputLimit: z.number().int().positive().nullable().default(null),
      model: z.string().max(300).optional()
    })
    .optional(),
  limit: z.number().int().min(1).max(200).optional()
});

export type DatasetPreviewInput = z.infer<typeof datasetPreviewSchema>;
