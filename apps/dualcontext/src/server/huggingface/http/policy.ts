// 요청 정책(순수): 어느 주소에 토큰을 붙이는지, 리다이렉트 다음 주소, 재시도 대기 시간.

/** 토큰은 설정한 허깅페이스 origin(스킴 + 호스트 + 포트가 정확히 같은 것)에만 붙인다. CDN(cdn-lfs.hf.co, *.cdn.hf.co, xethub 등)은 해당 없음. */
export function shouldAuthorize(url: URL, authOrigins: readonly string[]): boolean {
  return authOrigins.includes(url.origin);
}

export const redirectStatuses = new Set([301, 302, 303, 307, 308]);

/** Location 을 현재 주소 기준으로 풀고, http(s) 가 아니면 null. */
export function resolveRedirect(current: URL, location: string | null): URL | null {
  if (!location) return null;
  let next: URL;
  try {
    next = new URL(location, current);
  } catch {
    return null;
  }
  return next.protocol === "https:" || next.protocol === "http:" ? next : null;
}

export const retryStatuses = new Set([429, 500, 502, 503, 504]);

/**
 * 재시도 전 대기(ms). Retry-After(초 또는 HTTP 날짜) → RateLimit 헤더의 t=<초>(허깅페이스가 내보내는 IETF 초안 형식) → 지수 백오프 순.
 * attempt 는 0 부터. 결과는 [0, capMs].
 */
export function retryDelay(headers: { retryAfter: string | null; rateLimit: string | null }, attempt: number, baseMs: number, capMs: number, now = Date.now()): number {
  const clamp = (ms: number) => Math.max(0, Math.min(capMs, Math.round(ms)));
  const retryAfter = headers.retryAfter?.trim();
  if (retryAfter) {
    if (/^\d+(\.\d+)?$/.test(retryAfter)) return clamp(Number(retryAfter) * 1000);
    const at = Date.parse(retryAfter);
    if (!Number.isNaN(at)) return clamp(at - now);
  }
  const reset = headers.rateLimit?.match(/(?:^|[;,\s])t=(\d+)/);
  if (reset) return clamp(Number(reset[1]) * 1000);
  return clamp(baseMs * 2 ** attempt);
}

/** Link 헤더의 rel="next" 주소(Hub tree · 검색 페이지 넘김). */
export function nextLink(link: string | null): string | null {
  if (!link) return null;
  for (const part of link.split(",")) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="?next"?/);
    if (match) return match[1];
  }
  return null;
}
