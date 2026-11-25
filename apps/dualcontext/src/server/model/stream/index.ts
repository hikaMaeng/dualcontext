import type { ServerUsage } from "../../tokens/measure/index.js";

/** OpenAI 호환 chat/completions 스트림(SSE)의 누적 결과. reasoning 은 추론 글(토큰 어림용), usage 는 서버가 알려 준 사용량이다(있을 때만). */
export type StreamResult = { content: string; reasoningChars: number; finished: boolean; reasoning?: string; usage?: ServerUsage };

/** 스트림 가드(수신 상한)를 넘었다. 같은 요청을 다시 보내도 같으므로 재시도하지 않는다. */
export class StreamLimitError extends Error {}

/** 수신 상한. 줄 하나(개행 없는 입력 포함)와 누적 content 를 제한해 메모리와 동기 파싱 비용을 묶는다. */
export type StreamLimits = { maxContentChars: number; maxLineChars: number; usageGraceMs?: number };

export const defaultStreamLimits: StreamLimits = { maxContentChars: 4_000_000, maxLineChars: 1_000_000 };

/** finish_reason 뒤에 usage 조각 · [DONE] 을 더 기다리는 시간. 보내지 않는 서버에서 실행이 늘어지지 않게 짧게 둔다. */
const defaultUsageGraceMs = 3000;
/** 추론 글은 토큰 어림에만 쓴다. 이 길이에 닿으면 더 담지 않는다(그 뒤만큼 어림이 작아진다). */
const maxReasoningChars = 2_000_000;

/**
 * SSE 본문을 끝까지 읽어 본문(content)과 추론(reasoning_content) 길이를 모은다.
 * 청크 경계가 줄 중간에 걸쳐도 이어 붙여 해석한다. onChunk 는 바이트가 올 때마다 불린다(유휴 시간 측정용).
 * 정상 종료는 `data: [DONE]` 또는 finish_reason 이 있는 조각을 본 경우다. `[DONE]` 을 보거나 종료 뒤 usage 를 받으면 **바로 읽기를 멈추고** 스트림을 닫는다.
 * finish_reason 만 왔으면 usage 조각을 위해 usageGraceMs 까지만 더 읽는다(안 오면 닫고, 그 사이의 읽기 오류는 성공한 응답을 뒤집지 않는다).
 * limits 를 넘으면 StreamLimitError 로 중단한다(수신 중에 검사하므로 전체를 받은 뒤 자르지 않는다).
 */
export async function readChatStream(body: AsyncIterable<Uint8Array>, onChunk?: () => void, into?: StreamResult, limits: StreamLimits = defaultStreamLimits): Promise<StreamResult> {
  const decoder = new TextDecoder();
  // into 를 넘기면 읽는 도중(중단 포함)에도 호출자가 진행량을 볼 수 있다.
  const result: StreamResult = into ?? { content: "", reasoningChars: 0, finished: false };
  let buffer = "";
  let done = false;
  const handle = (line: string) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (data === "[DONE]") {
      result.finished = true;
      done = true;
      return;
    }
    let choice: { delta?: { content?: string; reasoning_content?: string }; finish_reason?: string | null } | undefined;
    try {
      const parsed = JSON.parse(data);
      if (parsed.usage) result.usage = parsed.usage;
      choice = parsed.choices?.[0];
    } catch {
      return;
    }
    if (choice?.delta?.content) result.content += choice.delta.content;
    if (choice?.delta?.reasoning_content) {
      result.reasoningChars += choice.delta.reasoning_content.length;
      if ((result.reasoning?.length ?? 0) < maxReasoningChars) result.reasoning = (result.reasoning ?? "") + choice.delta.reasoning_content;
    }
    if (choice?.finish_reason) result.finished = true;
    if (result.content.length > limits.maxContentChars) throw new StreamLimitError(`chat content exceeded ${limits.maxContentChars} chars`);
  };
  const iterator = body[Symbol.asyncIterator]();
  /** 아직 끝나지 않은 next(). 있으면 return() 을 기다리지 않는다(생성기는 next 가 끝날 때까지 return 을 미룬다). */
  let pending = false;
  const nextOrTimeout = async (ms: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = iterator.next();
    next.catch(() => undefined);
    pending = true;
    try {
      const step = await Promise.race([next, new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)))]);
      pending = step === null;
      return step;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    for (;;) {
      const step: IteratorResult<Uint8Array> | null = result.finished ? await nextOrTimeout(limits.usageGraceMs ?? defaultUsageGraceMs).catch(() => null) : await iterator.next();
      if (step === null || step.done) break;
      onChunk?.();
      buffer += decoder.decode(step.value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        handle(buffer.slice(0, newline).trim());
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
      if (buffer.length > limits.maxLineChars) throw new StreamLimitError(`chat stream line exceeded ${limits.maxLineChars} chars`);
      // 더 받을 것이 없으면 여기서 멈춘다(아래 finally 가 이터레이터를 정리해 연결이 닫힌다).
      if (done || (result.finished && result.usage)) return result;
    }
    handle((buffer + decoder.decode()).trim());
    return result;
  } finally {
    const closing = iterator.return?.();
    closing?.catch(() => undefined);
    if (!pending) await closing?.catch(() => undefined);
  }
}
