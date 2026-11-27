// 관리 API(/api/admin)와 내부 listener 앞의 요청 관문(express 미들웨어). 판정 규칙은 policy.ts.
// 포트: PORT(컨테이너 안 포트) · DUALCONTEXT_HOST_PORT(compose 가 게시한 호스트 포트, compose 의 environment 로 넘긴다) · DUALCONTEXT_PORT.
// 이름: 127.0.0.1 · localhost · [::1]. 다른 이름(사설 도메인 · 역프록시)을 쓰려면 DUALCONTEXT_ALLOWED_HOSTS=이름[:포트],… 로 더한다.
import type express from "express";
import { buildPolicy, crossOriginProblem, hostAllowed, type GuardPolicy } from "./policy.js";

export type { GuardPolicy } from "./policy.js";
export { buildPolicy } from "./policy.js";

/** 환경 변수로 정책을 만든다. */
export function readGuardPolicy(env: NodeJS.ProcessEnv = process.env): GuardPolicy {
  const ports = [env.PORT, env.DUALCONTEXT_HOST_PORT, env.DUALCONTEXT_PORT].map((value) => Number(value));
  const extra = (env.DUALCONTEXT_ALLOWED_HOSTS ?? "").split(",");
  return buildPolicy(ports, extra);
}

/**
 * Host 가 허용 목록 밖이면 421(host-not-allowed), 상태를 바꾸는 요청이 교차 출처면 403(cross-origin). 본문을 읽기 전에 판정한다
 * (원시 본문 업로드 PUT 도 본문을 받기 전에 끊는다: `Connection: close`).
 */
export function requestGuard(policy: GuardPolicy): express.RequestHandler {
  return (request, response, next) => {
    const reject = (status: number, error: string, reason: string) => {
      response.set("Connection", "close");
      response.status(status).json({ error, reason });
    };
    if (!hostAllowed(policy, request.headers.host)) return reject(421, "host-not-allowed", "the Host header is not one of this server's names");
    const origin = typeof request.headers.origin === "string" ? request.headers.origin : undefined;
    const site = request.headers["sec-fetch-site"];
    const problem = crossOriginProblem(policy, { method: request.method, origin, secFetchSite: typeof site === "string" ? site : undefined });
    if (problem) return reject(403, "cross-origin", problem);
    next();
  };
}
