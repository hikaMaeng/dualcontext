// 허깅페이스 HTTP 계층: 토큰 부착 범위, 리다이렉트 직접 추적, 429 · 5xx · 네트워크 오류 재시도, 오류 분류.
// 토큰은 요청마다 token() 으로 읽고(저장 · 삭제가 바로 반영된다) 이 모듈 밖으로 내보내지 않는다. 로그를 쓰지 않는다.
import { classifyResponse, HfError, redact, type HfService } from "../errors/index.js";
import { errorBodyMaxBytes, jsonMaxBytes, readCapped, readJsonCapped } from "./body.js";
import { nextLink, redirectStatuses, resolveRedirect, retryDelay, retryStatuses, shouldAuthorize } from "./policy.js";

export type HfHttpConfig = {
  /** Authorization 을 붙일 origin 목록(기본: https://huggingface.co, https://datasets-server.huggingface.co). */
  authOrigins: string[];
  userAgent: string;
  /** 첫 시도 뒤 추가 시도 수. */
  retries: number;
  retryBaseMs: number;
  retryCapMs: number;
  maxRedirects: number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
};

export type HfRequestInit = {
  method?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** false 면 리다이렉트 응답을 그대로 돌려준다(접근 확인용). 기본 true. */
  followRedirects?: boolean;
  /** json() 이 읽는 본문 상한(바이트). 기본 jsonMaxBytes(body.ts). */
  maxBytes?: number;
};

export type HfHttp = {
  token: () => Promise<string>;
  /** 응답을 그대로 돌려준다(상태 확인은 호출자). */
  fetch: (url: string, init?: HfRequestInit) => Promise<Response>;
  /** 2xx 가 아니면 분류한 HfError 를 던진다. */
  request: (url: string, service: HfService, init?: HfRequestInit) => Promise<Response>;
  json: <T>(url: string, service: HfService, init?: HfRequestInit) => Promise<T>;
  /** Link rel="next" 를 따라가며 배열 응답을 모은다. limit 개에서 멈춘다. */
  pages: <T>(url: string, service: HfService, limit: number, signal?: AbortSignal) => Promise<T[]>;
};

export const abortableSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

const isAbort = (error: unknown) => error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");

export function createHfHttp(config: HfHttpConfig, readToken: () => Promise<string>): HfHttp {
  /** 한 hop 을 재시도와 함께 보낸다. 재시도 대상 응답이 끝까지 오면 그 응답을 돌려준다(분류는 호출자). */
  const sendHop = async (url: URL, method: string, headers: Record<string, string>, signal: AbortSignal | undefined, token: string): Promise<Response> => {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await fetch(url, { method, headers, redirect: "manual", signal });
      } catch (error) {
        if (isAbort(error) || signal?.aborted) throw error;
        if (attempt >= config.retries) {
          const cause = error instanceof Error ? ((error.cause as { code?: string } | undefined)?.code ?? error.message) : String(error);
          throw new HfError("upstream", redact(`network error: ${cause}`, token));
        }
        await config.sleep(retryDelay({ retryAfter: null, rateLimit: null }, attempt, config.retryBaseMs, config.retryCapMs), signal);
        continue;
      }
      if (!retryStatuses.has(response.status) || attempt >= config.retries) return response;
      const wait = retryDelay({ retryAfter: response.headers.get("retry-after"), rateLimit: response.headers.get("ratelimit") }, attempt, config.retryBaseMs, config.retryCapMs);
      await response.body?.cancel().catch(() => undefined);
      await config.sleep(wait, signal);
    }
  };

  const send = async (raw: string, init: HfRequestInit, token: string): Promise<Response> => {
    let current: URL;
    try {
      current = new URL(raw);
    } catch {
      throw new HfError("bad-request", "invalid url");
    }
    if (current.protocol !== "https:" && current.protocol !== "http:") throw new HfError("bad-request", "unsupported url scheme");
    let method = (init.method ?? "GET").toUpperCase();
    // 호출자가 넣은 Authorization 은 버린다(부착 여부는 이 모듈만 정한다).
    const base: Record<string, string> = { "user-agent": config.userAgent };
    for (const [name, value] of Object.entries(init.headers ?? {})) if (name.toLowerCase() !== "authorization") base[name.toLowerCase()] = value;
    for (let hop = 0; ; hop++) {
      const headers = { ...base };
      if (token && shouldAuthorize(current, config.authOrigins)) headers.authorization = `Bearer ${token}`;
      const response = await sendHop(current, method, headers, init.signal, token);
      if (init.followRedirects === false || !redirectStatuses.has(response.status)) return response;
      const next = resolveRedirect(current, response.headers.get("location"));
      await response.body?.cancel().catch(() => undefined);
      if (!next) throw new HfError("upstream", "invalid redirect", response.status);
      if (hop + 1 > config.maxRedirects) throw new HfError("upstream", "too many redirects", response.status);
      if (response.status === 303 && method !== "HEAD") method = "GET";
      current = next;
    }
  };

  const fail = async (response: Response, service: HfService, token: string): Promise<never> => {
    let message = response.headers.get("x-error-message") ?? "";
    if (!message) {
      const text = await readCapped(response, errorBodyMaxBytes, { truncate: true })
        .then((bytes) => new TextDecoder().decode(bytes))
        .catch(() => "");
      try {
        message = String((JSON.parse(text) as { error?: unknown }).error ?? "");
      } catch {
        message = text;
      }
    } else {
      await response.body?.cancel().catch(() => undefined);
    }
    throw classifyResponse({ status: response.status, errorCode: response.headers.get("x-error-code"), message: redact(message.slice(0, 300), token), service, hasToken: token !== "" });
  };

  const request = async (url: string, service: HfService, init: HfRequestInit = {}) => {
    const token = await readToken();
    const response = await send(url, init, token);
    if (response.ok || (init.followRedirects === false && redirectStatuses.has(response.status))) return response;
    return fail(response, service, token);
  };

  const json = async <T>(url: string, service: HfService, init: HfRequestInit = {}): Promise<T> => {
    const response = await request(url, service, { ...init, headers: { accept: "application/json", ...init.headers } });
    try {
      return await readJsonCapped<T>(response, init.maxBytes ?? jsonMaxBytes);
    } catch (error) {
      if (error instanceof HfError) throw error;
      throw new HfError("upstream", "invalid json response", response.status);
    }
  };

  const pages = async <T>(url: string, service: HfService, limit: number, signal?: AbortSignal): Promise<T[]> => {
    const items: T[] = [];
    let next: string | null = url;
    while (next && items.length < limit) {
      const response = await request(next, service, { signal, headers: { accept: "application/json" } });
      const page = await readJsonCapped<T[]>(response, jsonMaxBytes).catch((error: unknown) => {
        if (error instanceof HfError) throw error;
        return null;
      });
      if (!Array.isArray(page)) throw new HfError("upstream", "invalid list response", response.status);
      items.push(...page);
      const link = nextLink(response.headers.get("link"));
      next = link ? new URL(link, next).toString() : null;
    }
    return items.slice(0, limit);
  };

  return {
    token: readToken,
    fetch: async (url, init = {}) => send(url, init, await readToken()),
    request,
    json,
    pages
  };
}
