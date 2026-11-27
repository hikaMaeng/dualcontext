import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import request from "supertest";
import { createApp } from "../app.js";
import { createInternalApp } from "../internal/index.js";
import { datasetUploadsRouter } from "../admin/dataset-sources/uploads/index.js";
import type { DatasetContext } from "../datasets/types.js";
import { readGuardPolicy } from "./index.js";
import { buildPolicy, crossOriginProblem, hostAllowed } from "./policy.js";

const policy = buildPolicy([18081, 18090], ["admin.internal", "proxy.lan:8443"]);

test("Host 허용 목록: 루프백 이름 × 설정 포트, 추가 이름, 그 밖(rebinding 도메인 · 다른 포트 · 포트 없음)은 거부", () => {
  for (const host of ["127.0.0.1:18081", "localhost:18081", "LOCALHOST:18090", "[::1]:18081", "admin.internal:18090", "proxy.lan:8443"]) assert.equal(hostAllowed(policy, host), true, host);
  for (const host of ["evil.example:18081", "127.0.0.1:3000", "localhost", "127.0.0.1.nip.io:18081", "proxy.lan:18081", "", undefined]) assert.equal(hostAllowed(policy, host), false, String(host));
});

test("교차 출처: 상태를 바꾸는 메서드만, Sec-Fetch-Site 는 same-origin · none 만, Origin 은 허용 Host 만, 둘 다 없으면 통과", () => {
  const check = (method: string, origin?: string, secFetchSite?: string) => crossOriginProblem(policy, { method, origin, secFetchSite });
  assert.equal(check("GET", "https://evil.example", "cross-site"), null, "읽기는 Host 검사만");
  assert.equal(check("POST"), null, "브라우저가 아닌 클라이언트");
  assert.equal(check("POST", "http://localhost:18081", "same-origin"), null);
  assert.equal(check("PUT", undefined, "none"), null);
  assert.equal(check("DELETE", "http://[::1]:18081"), null);
  assert.match(check("POST", "https://evil.example") ?? "", /origin/);
  assert.match(check("POST", undefined, "cross-site") ?? "", /cross-site/);
  assert.match(check("POST", undefined, "same-site") ?? "", /same-site/, "같은 호스트의 다른 포트(다른 로컬 웹앱)도 막는다");
  assert.match(check("PATCH", "null") ?? "", /opaque/);
  assert.match(check("POST", "http://localhost:3000") ?? "", /origin/);
  assert.match(check("POST", "file://") ?? "", /scheme|origin/);
});

test("환경 변수 정책: PORT · DUALCONTEXT_HOST_PORT · DUALCONTEXT_PORT, DUALCONTEXT_ALLOWED_HOSTS 로 더한다", () => {
  const fromEnv = readGuardPolicy({ PORT: "18081", DUALCONTEXT_HOST_PORT: "18555", DUALCONTEXT_ALLOWED_HOSTS: "box.local" });
  assert.equal(hostAllowed(fromEnv, "127.0.0.1:18555"), true);
  assert.equal(hostAllowed(fromEnv, "box.local:18081"), true);
  assert.equal(hostAllowed(fromEnv, "127.0.0.1:18082"), false);
});

/** createApp 경유(실제 배선): 재현 r2 의 단순 요청(text/plain · 본문 없음)과 rebinding Host 가 관리 API 에 닿지 않는가. */
test("관리 API 배선: 교차 출처 단순 요청 · 본문 없는 POST · 원시 업로드 PUT · rebinding Host 는 라우터에 닿기 전에 막고, 같은 출처와 스크립트 요청은 통과", async () => {
  const calls: string[] = [];
  const admin = express.Router();
  admin.use(datasetUploadsRouter({ dataDir: "/nonexistent" } as unknown as DatasetContext));
  admin.use(express.json());
  admin.post("/datasets/1/builds", (_request, response) => {
    calls.push("build");
    response.status(202).json({ id: 9 });
  });
  admin.get("/datasets", (_request, response) => void response.json([]));
  const app = createApp({ admin, guard: buildPolicy([18081]) });
  const host = "127.0.0.1:18081";

  // 재현 r2 의 모양: Content-Type text/plain, Origin = 공격자.
  const simple = await request(app).post("/api/admin/datasets/1/builds").set("Host", host).set("Origin", "https://evil.example").set("Content-Type", "text/plain").send("x");
  assert.equal(simple.status, 403);
  assert.equal(simple.body.error, "cross-origin");
  const bodiless = await request(app).post("/api/admin/datasets/1/builds").set("Host", host).set("Sec-Fetch-Site", "cross-site");
  assert.equal(bodiless.status, 403);
  const upload = await request(app).put("/api/admin/dataset-uploads?name=a.md").set("Host", host).set("Origin", "https://evil.example").send("x");
  assert.equal(upload.status, 403);
  const rebinding = await request(app).get("/api/admin/datasets").set("Host", "evil.example:18081");
  assert.equal(rebinding.status, 421);
  assert.deepEqual(calls, [], "막힌 요청은 라우터에 닿지 않았다");

  // 같은 출처 화면(front/lib/api: same-origin fetch) · 스크립트(Origin 없음) · 헬스는 통과.
  assert.equal((await request(app).post("/api/admin/datasets/1/builds").set("Host", host).set("Origin", "http://127.0.0.1:18081").set("Sec-Fetch-Site", "same-origin").send({})).status, 202);
  assert.equal((await request(app).post("/api/admin/datasets/1/builds").set("Host", "localhost:18081").send({})).status, 202);
  assert.equal((await request(app).get("/api/admin/datasets").set("Host", host)).status, 200);
  assert.equal((await request(app).get("/health").set("Host", "evil.example")).status, 200, "헬스는 관문 밖");
  assert.deepEqual(calls, ["build", "build"]);
});

test("내부 listener: 관문을 주면 루프백 이름 + 내부 포트만 받는다(MCP 중계는 http://127.0.0.1:<내부 포트>)", async () => {
  let ran = 0;
  const app = createInternalApp(async () => ((ran += 1), { isError: false, text: "ok" }), 10_000, buildPolicy([18082]));
  assert.equal((await request(app).post("/internal/augment").set("Host", "evil.example:18082").send({ query: "q" })).status, 421);
  assert.equal(ran, 0);
  const ok = await request(app).post("/internal/augment").set("Host", "127.0.0.1:18082").send({ query: "q" });
  assert.equal(ok.status, 200);
  assert.equal(ran, 1);
});
