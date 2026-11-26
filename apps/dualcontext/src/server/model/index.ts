import type pg from "pg";
import type { CallTokens } from "dualcontext_domain/common";
import { budgetLimits } from "dualcontext_domain/server";
import { Agent, fetch } from "undici";
import { createTaskQueue, RetryLater, type Priority, type QueueStats } from "../queue/index.js";
import { chatTokens, embeddingTokens, recordAttempt, serverOf, type ServerUsage } from "../tokens/measure/index.js";
import { countTokens } from "../tokens/counter/index.js";
import { usageScope, type UsageScope } from "../tokens/scope/index.js";
import { AiServerError, EmptyContentError, maxJsonBytes, newProgress, readBodyLimited, readErrorDetail, streamChat } from "./chat/index.js";
import { backoffMs, isTransient } from "./retry/index.js";

// 임베딩·모델 목록 호출용. 채팅은 chat/ 이 스트리밍으로 따로 다룬다(총 시간이 아니라 유휴 시간으로 끊는다).
// undici 의 헤더 대기 기본값(300초)은 느린 서버에서 `fetch failed` 가 되므로 호출 전용 Agent 로 늘린다.
const patient = new Agent({ headersTimeout: 900_000, bodyTimeout: 900_000 });

const positiveInt = (name: string, fallback: number): number => {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

/**
 * 채팅 호출 제어 기본값: 유휴 600초(토큰이 10분간 하나도 안 오면 멈춘 것), 총 1시간(안전장치), 일시 오류 총 4번 시도(2·4·8초 백오프 + 지터, 지연 재투입).
 * 소비자 수 = 추론 서버로 나가는 동시 요청의 상한이다(제한기가 아니라 큐를 당겨 가는 일꾼 수): 채팅 기본 9(HTTP 1 + stdio 2 세션이 각자 3씩 쓰던 합산),
 * 임베딩 기본 32(기존에는 제한이 없었다). 환경 변수 DUALCONTEXT_CHAT_WORKERS · DUALCONTEXT_EMBED_WORKERS 로 바꾼다. 설계: docs/execution-design.md.
 */
export const defaultChatControl = {
  idleMs: 600_000,
  totalMs: 3_600_000,
  attempts: 4,
  retryBaseMs: 2_000,
  chatWorkers: positiveInt("DUALCONTEXT_CHAT_WORKERS", 9),
  embedWorkers: positiveInt("DUALCONTEXT_EMBED_WORKERS", 32)
};
export type ChatControl = typeof defaultChatControl;

export type Endpoint = { baseUrl: string; model: string; apiKey: string; /** 채팅 모델의 컨텍스트 창(토큰). 없거나 0 이면 모른다. */ contextTokens?: number };
export type AiServer = { embedding: Endpoint; chat: Endpoint };

export class ModelNotConfigured extends Error {}

/** 프롬프트가 입력 한도(컨텍스트 창 - 추론 몫)보다 크다. 서버가 조용히 잘라 받는 일이 없게 보내기 전에 막는다(재시도하지 않는다). */
export class ContextOverflowError extends Error {
  constructor(readonly tokens: number, readonly window: number, readonly limit: number) {
    super(`prompt is ${tokens} tokens, over the input limit of ${limit} (context window ${window})`);
  }
}

/** 호출을 보낸 곳: 그때의 서버 주소(계정 정보 · 쿼리 제외)와 모델. 실패한 호출의 오류에도 `sentTo` 로 붙는다. */
export type SentTo = { server: string; model: string };

/** 한 번의 논리 호출 결과. attempts = 네트워크 시도 수(일시 오류 재시도 포함). tokens = 성공한 시도의 토큰(실패한 시도는 장부에만 남는다). */
export type ChatOutcome = { text: string; attempts: number; tokens?: CallTokens } & Partial<SentTo>;

export type RunBinding = { runKey: string; signal: AbortSignal; priority?: Priority };

/**
 * 추론 서버 클라이언트. chat · embed 는 각자의 **작업 큐**에 담기고 소비자(일꾼)가 당겨 간다(모든 요청을 받는다. 부하는 일꾼 수만큼).
 * - `forRun` 은 실행에 바인딩된 façade 를 돌려준다: runKey(공정성 단위)와 취소 신호가 모든 호출에 자동으로 붙는다.
 * - `background` 는 갱신 · 백필용(당기는 순서가 뒤, aging 으로 기아 방지). `pinned` 는 설정을 고정한다(DB 를 다시 읽지 않는다).
 * - 취소 · 일시 오류 재시도는 큐가 처리한다(RunAborted 는 재시도하지 않는다).
 * - **토큰 계측의 단일 관문**: HTTP 시도 하나마다 접수 때의 꼬리표(tokens/scope)로 장부에 적는다(성공 · 실패 · 재시도 모두).
 */
export interface ModelClient {
  settings(): Promise<AiServer>;
  listModels(kind: "embedding" | "chat"): Promise<string[]>;
  /** 입력 순서대로 임베딩을 돌려준다. 임베딩 모델이 비어 있으면 ModelNotConfigured. */
  embed(texts: string[]): Promise<number[][]>;
  /** 응답 텍스트. content 가 비면 오류로 올린다(max_tokens 는 제한하지 않는다: 추론 모델이라 제한하면 content 가 비어 온다). */
  chat(prompt: string): Promise<string>;
  chatDetailed(prompt: string): Promise<ChatOutcome>;
  forRun(binding: RunBinding): ModelClient;
  background(): ModelClient;
  pinned(ai: AiServer): ModelClient;
  stats(): { chat: QueueStats; embed: QueueStats };
  close(): Promise<void>;
}

type Bound = { runKey?: string; signal?: AbortSignal; priority?: Priority; pinned?: AiServer };
type ChatJob = { endpoint: Endpoint; prompt: string; scope: UsageScope };
type EmbedJob = { endpoint: Endpoint; model: string; texts: string[]; scope: UsageScope };

export function createModelClient(pool: pg.Pool, envApiKey: string, control: ChatControl = defaultChatControl): ModelClient {
  async function settings(): Promise<AiServer> {
    const { rows } = await pool.query(
      `select embedding_base_url, embedding_model, embedding_api_key, chat_base_url, chat_model, chat_api_key, chat_context_tokens from ai_server where id = 1`
    );
    const row = rows[0];
    return {
      embedding: { baseUrl: row.embedding_base_url, model: row.embedding_model, apiKey: row.embedding_api_key || envApiKey },
      chat: { baseUrl: row.chat_base_url, model: row.chat_model, apiKey: row.chat_api_key || envApiKey, contextTokens: Number(row.chat_context_tokens) || 0 }
    };
  }

  async function call(endpoint: Endpoint, path: string, body: unknown, signal?: AbortSignal) {
    // 추론 모델은 긴 컨텍스트에서 수 분이 걸리고, 한 서버를 여럿이 나눠 쓰면 대기까지 더해진다.
    const timeout = AbortSignal.timeout(900_000);
    const response = await fetch(`${endpoint.baseUrl.replace(/\/$/, "")}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(endpoint.apiKey ? { authorization: `Bearer ${endpoint.apiKey}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      dispatcher: patient
    });
    if (!response.ok) throw new AiServerError(response.status, path, await readErrorDetail(response));
    // 수신 중 바이트 상한 안에서만 읽고 파싱한다(큰 응답이 이벤트 루프를 오래 잡지 않게).
    return JSON.parse(await readBodyLimited(response, maxJsonBytes)) as Record<string, any>;
  }

  /** 일시 오류면 지연 재투입을 요청하고, 아니면 그대로 던진다. 취소는 재시도하지 않는다. */
  const retryOrThrow = (error: unknown, attempt: number, signal: AbortSignal): never => {
    if (!signal.aborted && isTransient(error) && attempt < control.attempts) throw new RetryLater(backoffMs(control.retryBaseMs, attempt), error);
    throw error;
  };

  const chatQueue = createTaskQueue<ChatJob, ChatOutcome>({
    workers: control.chatWorkers,
    attempt: async (job, { attempt, signal }) => {
      const started = Date.now();
      const progress = newProgress();
      const measure = () => chatTokens(job.prompt, progress.content, progress.reasoning ?? "", progress.usage);
      const sentTo: SentTo = { server: serverOf(job.endpoint.baseUrl), model: job.endpoint.model };
      const record = (ok: boolean, tokens?: CallTokens) => recordAttempt(job.scope, { kind: "chat", ...sentTo, ok, ms: Date.now() - started, ...(tokens ? { tokens } : {}) });
      try {
        const text = await streamChat(job.endpoint, job.prompt, control, signal, progress);
        if (text === "") throw new EmptyContentError("chat model returned empty content");
        const tokens = measure();
        record(true, tokens);
        return { text, attempts: attempt, tokens, ...sentTo };
      } catch (error) {
        // 서버가 받은 요청만 토큰을 쓴다. 장부가 없으면 실패한 시도를 셀 이유가 없다.
        if (job.scope.ledger) record(false, progress.accepted ? measure() : undefined);
        return retryOrThrow(error, attempt, signal);
      }
    }
  });

  const embedQueue = createTaskQueue<EmbedJob, number[][]>({
    workers: control.embedWorkers,
    attempt: async (job, { attempt, signal }) => {
      const started = Date.now();
      // 장부가 없는 호출(실행 밖 백필 등)은 세지 않는다.
      const record = (ok: boolean, usage?: ServerUsage) => {
        if (job.scope.ledger) recordAttempt(job.scope, { kind: "embedding", server: serverOf(job.endpoint.baseUrl), model: job.model, ok, ms: Date.now() - started, ...(ok ? { tokens: embeddingTokens(job.texts, usage) } : {}) });
      };
      try {
        const json = await call(job.endpoint, "/embeddings", { model: job.model, input: job.texts }, signal);
        const vectors = (json.data as { index: number; embedding: number[] }[]).sort((a, b) => a.index - b.index).map((entry) => entry.embedding);
        record(true, json.usage as ServerUsage | undefined);
        return vectors;
      } catch (error) {
        record(false);
        return retryOrThrow(error, attempt, signal);
      }
    }
  });

  function bind(bound: Bound): ModelClient {
    const resolve = bound.pinned ? async () => bound.pinned as AiServer : settings;
    const submitOptions = () => ({ ...(bound.runKey !== undefined ? { runKey: bound.runKey } : {}), ...(bound.priority ? { priority: bound.priority } : {}), ...(bound.signal ? { signal: bound.signal } : {}) });
    const client: ModelClient = {
      settings: resolve,
      async listModels(kind) {
        const endpoint = (await resolve())[kind];
        return ((await call(endpoint, "/models", undefined, bound.signal)).data as { id: string }[]).map((model) => model.id);
      },
      async embed(texts) {
        const scope = usageScope();
        const { embedding } = await resolve();
        if (!embedding.model) throw new ModelNotConfigured("embedding model is not configured");
        return embedQueue.submit({ endpoint: embedding, model: embedding.model, texts, scope }, submitOptions());
      },
      async chatDetailed(prompt) {
        const scope = usageScope();
        const { chat } = await resolve();
        if (!chat.model) throw new ModelNotConfigured("chat model is not configured");
        // 창에서 추론 몫을 뺀 입력 한도를 넘는 프롬프트는 답이 만들어질 자리가 없으므로 보내지 않는다.
        const limits = budgetLimits(chat.contextTokens);
        if (limits) {
          const tokens = countTokens(prompt);
          if (tokens > limits.input) throw Object.assign(new ContextOverflowError(tokens, limits.window, limits.input), { sentTo: { server: serverOf(chat.baseUrl), model: chat.model } });
        }
        return chatQueue.submit({ endpoint: chat, prompt, scope }, submitOptions()).catch((error: unknown) => {
          throw error instanceof Error ? Object.assign(error, { sentTo: { server: serverOf(chat.baseUrl), model: chat.model } }) : error;
        });
      },
      async chat(prompt) {
        return (await client.chatDetailed(prompt)).text;
      },
      forRun: (binding) => bind({ ...bound, ...binding }),
      background: () => bind({ ...bound, priority: "background" }),
      pinned: (ai) => bind({ ...bound, pinned: ai }),
      stats: () => ({ chat: chatQueue.stats(), embed: embedQueue.stats() }),
      close: async () => {
        await Promise.all([chatQueue.close(), embedQueue.close()]);
      }
    };
    return client;
  }

  return bind({});
}
