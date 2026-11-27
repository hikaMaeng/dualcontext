import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readGuardPolicy, requestGuard, type GuardPolicy } from "./http-guard/index.js";

export type AppOptions = {
  /** Resolves true when the database answers. Omitted: health reports process liveness only. */
  checkDatabase?: () => Promise<boolean>;
  /** 관리자 API. /api/admin 아래에 붙는다. */
  admin?: express.Router;
  /** 관리자 API 앞 요청 관문(Host 허용 목록 · 교차 출처 차단, http-guard). 생략하면 환경 변수(PORT · DUALCONTEXT_HOST_PORT …)로 만든다. */
  guard?: GuardPolicy;
};

export function createApp(options: AppOptions = {}) {
  const app = express();
  const serverDir = path.dirname(fileURLToPath(import.meta.url));
  const frontDir = path.resolve(serverDir, "../front");

  const health = async (_request: express.Request, response: express.Response) => {
    if (!options.checkDatabase) {
      response.json({ status: "ok", service: "dualcontext" });
      return;
    }
    const databaseUp = await options.checkDatabase().catch(() => false);
    response.status(databaseUp ? 200 : 503).json({
      status: databaseUp ? "ok" : "degraded",
      service: "dualcontext",
      database: databaseUp ? "ok" : "unavailable"
    });
  };

  app.get("/health", health);
  app.get("/api/health", health);

  // 관문은 관리 API 의 모든 라우터(원시 본문 업로드 포함)보다 앞에 둔다. 헬스(/health · /api/health)와 화면 파일은 상태를 바꾸지 않아 관문 밖이다.
  if (options.admin) app.use("/api/admin", requestGuard(options.guard ?? readGuardPolicy()), options.admin);

  app.use(express.static(frontDir));
  app.get("/{*path}", (_request, response) => {
    response.sendFile(path.join(frontDir, "index.html"));
  });

  return app;
}
