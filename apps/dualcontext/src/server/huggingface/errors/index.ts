// 허깅페이스 오류 분류(순수). 응답의 상태 · X-Error-Code · X-Error-Message 로 호출자가 구분할 수 있는 코드를 만든다.
// 확인한 실제 응답(2026-11-27, 공개 읽기 전용 호출):
//   Hub 없는 저장소(토큰 없음)        401, X-Error-Message "Invalid username or password."(코드 없음) — 비공개와 구분되지 않는다
//   Hub gated 파일(토큰 없음)         401, X-Error-Code GatedRepo
//   Hub 없는 파일                     404, X-Error-Code EntryNotFound
//   Hub 없는 revision                 404, X-Error-Code RevisionNotFound
//   datasets-server 없음 · 비공개 · gated(토큰 없음)  401, x-error-code ExternalUnauthenticatedError
//   datasets-server 없는 분할          404, x-error-code ResponseNotFound
//   datasets-server length > 100       422, x-error-code InvalidParameter
// 토큰이 있을 때의 Hub 404(RepoNotFound)는 "없음 또는 권한 없는 비공개"다(Hub 가 둘을 구분해 주지 않는다).
import type { HfAccess } from "dualcontext_domain/common";

/**
 * no-token: 토큰이 필요한 작업인데 저장된 토큰이 없다.
 * invalid-token: 토큰이 있는데 Hub 가 401 을 돌려줬다(만료 · 철회 · 오타).
 * auth-required: 토큰 없이 401 — 없는 저장소이거나 비공개라 토큰이 필요하다(Hub 가 둘을 구분하지 않는다).
 * not-found: 토큰이 있는데 없는 저장소(또는 그 토큰으로 볼 수 없는 비공개 저장소).
 * entry-not-found · revision-not-found: 저장소는 있지만 파일 · revision 이 없다.
 * gated: 접근 승인이 필요한 저장소. access 가 none(미신청 · 토큰 없음) 또는 pending(승인 대기).
 * forbidden: 토큰 권한 부족(fine-grained 토큰의 범위 밖 등).
 * rate-limited: 재시도 뒤에도 429. upstream: 재시도 뒤에도 5xx, 네트워크 오류, 예상 밖 응답.
 * viewer-unavailable: datasets-server 가 이 데이터셋을 제공하지 않는다(저장소 자체는 접근 가능). 원본 파일로 폴백하는 기준.
 * bad-request: 요청 값 오류(400 · 422).
 */
export type HfErrorCode =
  | "no-token"
  | "invalid-token"
  | "auth-required"
  | "not-found"
  | "entry-not-found"
  | "revision-not-found"
  | "gated"
  | "forbidden"
  | "rate-limited"
  | "upstream"
  | "viewer-unavailable"
  | "bad-request";

/** 메시지는 redact 를 거친 짧은 글이다(토큰 · 요청 헤더를 담지 않는다). */
export class HfError extends Error {
  readonly code: HfErrorCode;
  /** 허깅페이스가 돌려준 HTTP 상태(네트워크 오류 · 내부 판단이면 0). */
  readonly status: number;
  readonly access?: HfAccess;
  constructor(code: HfErrorCode, message: string, status = 0, access?: HfAccess) {
    super(redact(message));
    this.name = "HfError";
    this.code = code;
    this.status = status;
    if (access) this.access = access;
  }
}

export type HfService = "hub" | "viewer";

/** 응답 한 건을 분류한다. message 는 X-Error-Message 또는 본문 앞부분(호출자가 읽어 넘긴다). */
export function classifyResponse(input: { status: number; errorCode: string | null; message: string; service: HfService; hasToken: boolean }): HfError {
  const { status, errorCode, service, hasToken } = input;
  const message = input.message.slice(0, 300) || `HTTP ${status}`;
  if (errorCode === "GatedRepo") return new HfError("gated", message, status, hasToken && /awaiting|pending|review/i.test(message) ? "pending" : "none");
  if (errorCode === "EntryNotFound") return new HfError("entry-not-found", message, status);
  if (errorCode === "RevisionNotFound") return new HfError("revision-not-found", message, status);
  if (errorCode === "RepoNotFound") return new HfError(hasToken ? "not-found" : "auth-required", message, status);
  if (status === 429) return new HfError("rate-limited", message, status);
  if (status >= 500) return new HfError("upstream", message, status);
  if (status === 400 || status === 422) return new HfError("bad-request", message, status);
  if (service === "viewer") {
    // datasets-server 의 401 · 403 · 404 · 501 은 "여기서는 볼 수 없다"는 뜻이다. 정확한 이유는 Hub 정보로 다시 가린다.
    return new HfError("viewer-unavailable", message, status);
  }
  if (status === 401) return new HfError(hasToken ? "invalid-token" : "auth-required", message, status);
  if (status === 403) return new HfError("forbidden", message, status);
  if (status === 404) return new HfError(hasToken ? "not-found" : "auth-required", message, status);
  return new HfError("upstream", message, status);
}

/** 관리 API 응답 상태. 토큰 · 내부 상태를 드러내지 않는 범위에서 의미를 살린다. */
export function httpStatusOf(code: HfErrorCode): number {
  switch (code) {
    case "no-token":
    case "bad-request":
      return 400;
    case "invalid-token":
    case "auth-required":
      return 401;
    case "gated":
    case "forbidden":
      return 403;
    case "not-found":
    case "entry-not-found":
    case "revision-not-found":
      return 404;
    case "rate-limited":
      return 429;
    case "viewer-unavailable":
      return 424;
    default:
      return 502;
  }
}

/** 허깅페이스 토큰 모양(hf_ + 영숫자)과 Bearer 값을 지운다. 오류 메시지 · 로그로 나가는 모든 글이 지난다. */
export function redact(text: string, ...secrets: string[]): string {
  let out = text;
  for (const secret of secrets) if (secret) out = out.split(secret).join("[redacted]");
  return out.replace(/hf_[A-Za-z0-9]{8,}/g, "[redacted]").replace(/Bearer\s+\S+/gi, "Bearer [redacted]");
}
