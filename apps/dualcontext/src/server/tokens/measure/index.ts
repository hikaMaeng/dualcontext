import type { CallTokens, UsageKind } from "dualcontext_domain/common";
import { countTokens } from "../counter/index.js";
import type { UsageScope } from "../scope/index.js";

/** 서버가 알려 준 사용량(OpenAI 호환 `usage`). 없는 값은 없는 대로 둔다. */
export type ServerUsage = { prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } | null };

/**
 * 서버가 알려 준 값으로 믿을 수 있는가. 센 글이 있는데 0 이면 보고하지 않은 것으로 본다
 * (사용량을 모르는 중계 서버가 임베딩 `prompt_tokens: 0` 을 돌려준다).
 */
const reportedCount = (value: unknown, estimate: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && (value > 0 || estimate === 0);

/** 채팅 요청 하나의 토큰. 서버 값이 있으면 그것을, 없으면 토크나이저로 센 값을 쓴다. */
export function chatTokens(prompt: string, content: string, reasoning: string, usage?: ServerUsage): CallTokens {
  const estimatedInput = countTokens(prompt);
  const estimatedReasoning = countTokens(reasoning);
  const estimatedOutput = countTokens(content) + estimatedReasoning;
  const input = reportedCount(usage?.prompt_tokens, estimatedInput) ? usage?.prompt_tokens : undefined;
  const output = reportedCount(usage?.completion_tokens, estimatedOutput) ? usage?.completion_tokens : undefined;
  const reported = usage?.completion_tokens_details?.reasoning_tokens;
  const effectiveOutput = output ?? estimatedOutput;
  return {
    input: input ?? estimatedInput,
    output: effectiveOutput,
    reasoning: Math.min(reportedCount(reported, estimatedReasoning) ? reported : estimatedReasoning, effectiveOutput),
    source: input !== undefined && output !== undefined ? "server" : input === undefined && output === undefined ? "estimate" : "mixed",
    estimatedInput,
    estimatedOutput
  };
}

/** 임베딩 요청 하나의 토큰(출력 없음). 임베딩 모델의 토크나이저는 다를 수 있어 어림값은 참고치다. */
export function embeddingTokens(texts: string[], usage?: ServerUsage): CallTokens {
  const estimatedInput = texts.reduce((total, text) => total + countTokens(text), 0);
  const input = reportedCount(usage?.prompt_tokens, estimatedInput) ? usage?.prompt_tokens : undefined;
  return { input: input ?? estimatedInput, output: 0, reasoning: 0, source: input === undefined ? "estimate" : "server", estimatedInput, estimatedOutput: 0 };
}

/** 기록에 남기는 서버 주소. 계정 정보 · 쿼리 · 조각은 비밀이 섞일 수 있어 버린다. */
export function serverOf(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    return `${url.origin}${url.pathname}`.replace(/\/$/, "");
  } catch {
    return "(invalid url)";
  }
}

/**
 * 요청 하나(HTTP 시도 하나)를 접수 때의 꼬리표와 보낸 서버 · 모델로 장부에 적는다. 장부가 없으면 아무것도 하지 않는다.
 * tokens 가 없으면 서버가 받지 않은 요청이라 토큰 0 이다.
 */
export function recordAttempt(scope: UsageScope, request: { kind: UsageKind; server: string; model: string; ok: boolean; ms: number; tokens?: CallTokens }): void {
  const { tokens, ...sent } = request;
  scope.ledger?.record({
    ...sent,
    node: scope.node ?? "query",
    stage: scope.stage ?? "other",
    ...(scope.researcher !== undefined ? { researcher: scope.researcher } : {}),
    ...(scope.router !== undefined ? { router: scope.router } : {}),
    input: tokens?.input ?? 0,
    output: tokens?.output ?? 0,
    reasoning: tokens?.reasoning ?? 0,
    estimatedInput: tokens?.estimatedInput ?? 0,
    estimatedOutput: tokens?.estimatedOutput ?? 0,
    source: tokens?.source ?? "none"
  });
}
