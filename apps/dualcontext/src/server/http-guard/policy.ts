// 관리 API 요청 관문의 판정(순수). 관리 API 는 인증이 없고 루프백으로만 게시한다. 그래도 브라우저를 거치는 두 공격이 남는다:
// (1) DNS rebinding: 공격자 도메인이 127.0.0.1 로 풀리면 그 페이지가 같은 출처로 관리 API 를 읽고 쓴다 → Host 허용 목록으로 막는다
//     (공격자 페이지가 보내는 Host 는 공격자 도메인이다).
// (2) 교차 출처 요청(CSRF): 사전 요청이 없는 단순 요청(text/plain · form · 본문 없는 POST)은 브라우저가 그대로 보낸다
//     → 상태를 바꾸는 메서드는 Origin · Sec-Fetch-Site 가 같은 출처가 아니면 막는다(Content-Type 이나 본문 유무에 기대지 않는다).
// 브라우저가 아닌 클라이언트(적재 스크립트 · 시험 스크립트 · 헬스 확인 · MCP 중계)는 Origin · Sec-Fetch-Site 를 보내지 않으므로 Host 만 맞으면 통과한다.

export type GuardPolicy = {
  /** 허용하는 Host 값(소문자 `이름:포트`, IPv6 는 `[::1]:포트`). */
  hosts: ReadonlySet<string>;
};

/** 기본 허용 이름(루프백). */
export const loopbackNames = ["127.0.0.1", "localhost", "[::1]"] as const;

/** 상태를 바꾸지 않는 메서드(교차 출처 검사를 하지 않는다). */
const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

const validPort = (value: number) => Number.isInteger(value) && value >= 1 && value <= 65535;

/**
 * 정책을 만든다. ports = 이 서버가 불리는 포트(컨테이너 포트 · 게시된 호스트 포트). extra = 운영자가 더하는 Host(`이름` 이면 ports 와 곱하고 `이름:포트` 면 그대로).
 */
export function buildPolicy(ports: number[], extra: string[] = []): GuardPolicy {
  const usable = [...new Set(ports.filter(validPort))];
  const hosts = new Set<string>();
  const add = (name: string) => {
    for (const port of usable) hosts.add(`${name}:${port}`);
  };
  for (const name of loopbackNames) add(name);
  for (const raw of extra) {
    const entry = raw.trim().toLowerCase();
    if (entry === "") continue;
    if (/:\d+$/.test(entry) && !/^\[[^\]]*$/.test(entry)) hosts.add(entry);
    else add(entry);
  }
  return { hosts };
}

/** Host 헤더가 허용 목록에 있는가(포트가 없는 Host 는 허용하지 않는다: 이 서버는 기본 포트 80 에서 돌지 않는다). */
export function hostAllowed(policy: GuardPolicy, host: string | undefined): boolean {
  if (!host) return false;
  return policy.hosts.has(host.trim().toLowerCase());
}

/**
 * 교차 출처 판정. 막아야 하면 이유, 아니면 null.
 * - 안전한 메서드(GET · HEAD · OPTIONS)는 보지 않는다.
 * - Sec-Fetch-Site 가 있으면 same-origin · none(주소창 · 북마크)만 허용(same-site = 같은 호스트의 다른 포트도 막는다).
 * - Origin 이 있으면 `null` 이 아니고 http(s) 이며 Host 허용 목록 안이어야 한다.
 * - 둘 다 없으면(브라우저가 아닌 클라이언트) 허용.
 */
export function crossOriginProblem(policy: GuardPolicy, request: { method: string; origin?: string; secFetchSite?: string }): string | null {
  if (safeMethods.has(request.method.toUpperCase())) return null;
  const site = request.secFetchSite?.trim().toLowerCase();
  if (site && site !== "same-origin" && site !== "none") return `sec-fetch-site ${site}`;
  const origin = request.origin?.trim();
  if (origin === undefined || origin === "") return null;
  if (origin.toLowerCase() === "null") return "opaque origin";
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return "malformed origin";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "origin scheme";
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  if (!policy.hosts.has(`${url.hostname.toLowerCase()}:${port}`)) return `origin ${url.origin}`;
  return null;
}
