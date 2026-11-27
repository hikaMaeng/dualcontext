// 데이터셋 시험 도구(담당 D, 시험 전용 — 서버 코드는 가져오지 않는다): 모의 임베딩 모델 · 임시 스키마 · 문서 생성.
// 실제 DB 시험은 DUALCONTEXT_TEST_DATABASE_URL(pgvector 확장이 있는 PostgreSQL)이 있을 때만 돈다. 임시 스키마 하나만 만들고 지운다.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import type { AiServer, ModelClient } from "../../model/index.js";
import { recordAttempt } from "../../tokens/measure/index.js";
import { usageScope } from "../../tokens/scope/index.js";
import type { ChunkedDocument } from "../chunk/index.js";
import type { DatasetChunk, DatasetDocument } from "../types.js";

export const testDatabaseUrl = process.env.DUALCONTEXT_TEST_DATABASE_URL;
export const skipWithoutDatabase = testDatabaseUrl ? false : "DUALCONTEXT_TEST_DATABASE_URL 이 없어 건너뜀";

const datasetsSql = new URL("../../../../docker/initdb/012_user_datasets.sql", import.meta.url);

/** 임시 스키마 + datasets · dataset_builds(운영과 같은 SQL) + 최소 researchers 테이블. drop() 으로 지운다. */
export async function createTestSchema(name: string): Promise<{ pool: pg.Pool; drop: () => Promise<void> }> {
  const url = testDatabaseUrl as string;
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  await admin.query("create extension if not exists vector");
  await admin.query(`drop schema if exists ${name} cascade`);
  await admin.query(`create schema ${name}`);
  await admin.end();
  const pool = new pg.Pool({ connectionString: url, max: 6, options: `-c search_path=${name},public` });
  await pool.query("create table researchers (id serial primary key, name text not null unique, type text not null, config jsonb not null default '{}')");
  await pool.query(readFileSync(datasetsSql, "utf8"));
  return {
    pool,
    drop: async () => {
      await pool.end();
      const cleanup = new pg.Pool({ connectionString: url, max: 1 });
      await cleanup.query(`drop schema if exists ${name} cascade`);
      await cleanup.end();
    }
  };
}

/**
 * 임시 데이터베이스(public 스키마를 쓰는 옛 경로 — collect/pgvector 는 "public"."<table>" 로 읽는다 — 를 그대로 시험할 때).
 * 같은 서버에 새 데이터베이스를 만들고 drop() 으로 지운다. createTestSchema 와 같은 테이블을 준비한다.
 */
export async function createTestDatabase(name: string): Promise<{ pool: pg.Pool; drop: () => Promise<void> }> {
  const url = testDatabaseUrl as string;
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  await admin.query(`drop database if exists ${name}`);
  await admin.query(`create database ${name}`);
  await admin.end();
  const target = new URL(url);
  target.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: target.toString(), max: 6 });
  await pool.query("create extension if not exists vector");
  await pool.query("create table researchers (id serial primary key, name text not null unique, type text not null, config jsonb not null default '{}')");
  await pool.query(readFileSync(datasetsSql, "utf8"));
  return {
    pool,
    drop: async () => {
      await pool.end();
      const cleanup = new pg.Pool({ connectionString: url, max: 1 });
      await cleanup.query(`drop database if exists ${name}`);
      await cleanup.end();
    }
  };
}

/** 글 → 결정적 단위 벡터. 글 안에 `@v:1,0,0.5` 가 있으면 그 값을 정규화해 쓴다(검색 시험이 점수를 정한다). */
export function vectorOf(text: string, dims: number): number[] {
  const marker = /@v:([-\d.,eE]+)/.exec(text);
  let values: number[];
  if (marker) {
    values = (marker[1] as string).split(",").map(Number);
    while (values.length < dims) values.push(0);
    values = values.slice(0, dims);
  } else {
    const digest = createHash("sha256").update(text).digest();
    values = Array.from({ length: dims }, (_, index) => (digest[index % digest.length] as number) / 255 - 0.5 + index * 1e-6);
  }
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0)) || 1;
  return values.map((value) => value / norm);
}

export type MockModelCalls = { requests: number; texts: string[]; models: string[]; active: number; maxActive: number };

/**
 * 모의 임베딩 모델: 모델 이름 → 차원(dims). pinned 로 고른 모델 · forRun 의 취소 신호를 따른다.
 * delayMs 만큼 기다리며(그 사이 취소되면 AbortError), fail() 이 true 면 오류를 던진다.
 */
export function mockModel(options: { defaultModel: string; dims: Record<string, number>; delayMs?: number; fail?: () => boolean }): { model: ModelClient; calls: MockModelCalls } {
  const calls: MockModelCalls = { requests: 0, texts: [], models: [], active: 0, maxActive: 0 };
  const make = (pinnedModel: string | undefined, signal: AbortSignal | undefined): ModelClient => {
    const settings = async (): Promise<AiServer> => ({
      embedding: { baseUrl: "http://mock.invalid/v1", model: pinnedModel ?? options.defaultModel, apiKey: "" },
      chat: { baseUrl: "http://mock.invalid/v1", model: "mock-chat", apiKey: "" }
    });
    return {
      settings,
      listModels: async () => Object.keys(options.dims),
      async embed(texts) {
        const model = pinnedModel ?? options.defaultModel;
        const dims = options.dims[model];
        if (dims === undefined) throw new Error(`mock model ${model} is unknown`);
        calls.active += 1;
        calls.maxActive = Math.max(calls.maxActive, calls.active);
        try {
          if (options.delayMs) {
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(resolve, options.delayMs);
              signal?.addEventListener("abort", () => {
                clearTimeout(timer);
                reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
              });
            });
          }
          if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
          if (options.fail?.()) throw new Error("mock embedding failure");
          calls.requests += 1;
          // 진짜 모델 클라이언트처럼 접수 때의 꼬리표(장부)에 요청 하나를 적는다(토큰 수는 세지 않는다).
          recordAttempt(usageScope(), { kind: "embedding", server: "mock.invalid", model, ok: true, ms: 0 });
          calls.texts.push(...texts);
          calls.models.push(model);
          return texts.map((text) => vectorOf(text, dims));
        } finally {
          calls.active -= 1;
        }
      },
      chat: async () => "",
      chatDetailed: async () => ({ text: "", attempts: 1 }),
      forRun: (binding) => make(pinnedModel, binding.signal),
      background: () => make(pinnedModel, signal),
      pinned: (ai) => make(ai.embedding.model, signal),
      stats: () => ({ chat: {}, embed: {} }) as unknown as ReturnType<Pick<ModelClient, "stats">["stats"]>,
      close: async () => undefined
    };
  };
  return { model: make(undefined, undefined), calls };
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** 시험 문서. 본문의 빈 줄이 청크 경계다(fakeChunk). */
export function testDocument(docId: string, body: string, title = docId): DatasetDocument {
  return { docId, sourceId: docId, title, body, embedText: body, markdown: false, tabular: false, contentHash: sha256(`${body}\u0000${body}\u0000${title}`) };
}

/** 모의 청킹: 빈 줄로 나눈 문단 하나 = 청크 하나(토큰 = 단어 수). */
export async function fakeChunk(document: DatasetDocument): Promise<ChunkedDocument> {
  const parts = document.body.split(/\n\n+/).filter((part) => part.trim() !== "");
  return {
    chunks: parts.map((part, chunkIndex) => ({
      docId: document.docId,
      sourceId: document.sourceId,
      chunkIndex,
      title: document.title,
      body: part,
      embedText: part,
      tokenCount: part.split(/\s+/).length,
      contentHash: document.contentHash
    })),
    oversized: 0,
    splitSentences: 0,
    midSentenceCuts: 0,
    noOverlapChunks: 0,
    semantic: null
  };
}
