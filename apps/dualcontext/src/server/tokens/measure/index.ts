import type { CallTokens, TokenTally, UsageKind } from "dualcontext_domain/common";
import { countTokens } from "../counter/index.js";
import type { UsageScope } from "../scope/index.js";

/** 서버가 알려 준 사용량(OpenAI 호환 `usage`). 없는 값은 없는 대로 둔다. */
export type ServerUsage = { prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } | null };

const valid = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** 채팅 요청 하나의 토큰. 서버 값이 있으면 그것을, 없으면 토크나이저로 센 값을 쓴다. */
export function chatTokens(prompt: string, content: string, reasoning: string, usage?: ServerUsage): CallTokens {
  const estimatedInput = countTokens(prompt);
  const estimatedReasoning = countTokens(reasoning);
  const estimatedOutput = countTokens(content) + estimatedReasoning;
  const input = valid(usage?.prompt_tokens) ? usage.prompt_tokens : undefined;
  const output = valid(usage?.completion_tokens) ? usage.completion_tokens : undefined;
  const reported = usage?.completion_tokens_details?.reasoning_tokens;
  const effectiveOutput = output ?? estimatedOutput;
  return {
    input: input ?? estimatedInput,
    output: effectiveOutput,
    reasoning: Math.min(valid(reported) ? reported : estimatedReasoning, effectiveOutput),
    source: input !== undefined && output !== undefined ? "server" : input === undefined && output === undefined ? "estimate" : "mixed",
    estimatedInput,
    estimatedOutput
  };
}

/** 임베딩 요청 하나의 토큰(출력 없음). 임베딩 모델의 토크나이저는 다를 수 있어 어림값은 참고치다. */
export function embeddingTokens(texts: string[], usage?: ServerUsage): CallTokens {
  const estimatedInput = texts.reduce((total, text) => total + countTokens(text), 0);
  const input = valid(usage?.prompt_tokens) ? usage.prompt_tokens : undefined;
  return { input: input ?? estimatedInput, output: 0, reasoning: 0, source: input === undefined ? "estimate" : "server", estimatedInput, estimatedOutput: 0 };
}

/**
 * 요청 하나(HTTP 시도 하나)를 접수 때의 꼬리표로 장부에 적는다. 장부가 없으면 아무것도 하지 않는다.
 * tokens 가 없으면 서버가 받지 않은 요청이라 토큰 0 이다.
 */
export function recordAttempt(scope: UsageScope, request: { kind: UsageKind; model: string; ok: boolean; ms: number; tokens?: CallTokens }): void {
  const { tokens } = request;
  const tally: TokenTally = {
    calls: 1,
    failed: request.ok ? 0 : 1,
    measured: tokens?.source === "server" ? 1 : 0,
    input: tokens?.input ?? 0,
    output: tokens?.output ?? 0,
    reasoning: tokens?.reasoning ?? 0,
    estimatedInput: tokens?.estimatedInput ?? 0,
    estimatedOutput: tokens?.estimatedOutput ?? 0,
    ms: request.ms
  };
  scope.ledger?.record({ node: scope.node ?? "query", stage: scope.stage ?? "other", kind: request.kind, model: request.model, ...(scope.researcher !== undefined ? { researcher: scope.researcher } : {}), tally });
}
