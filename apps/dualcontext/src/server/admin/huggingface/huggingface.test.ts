// 관리 API 시험: 설정 저장 · 확인 · 삭제, 탐색 오류 코드, 그리고 어떤 응답 · 로그에도 토큰 값이 없다는 것.
// 모의 허깅페이스 서버(실제 호출 없음)와 메모리 hf_settings 를 쓴다. adminRouter 와 같은 순서로 express.json() → 라우터를 붙인다.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type http from "node:http";
import { after, before, describe, it } from "node:test";
import express from "express";
import { createHfClient } from "../../huggingface/index.js";
import { captureOutput, memoryPool, startMock, type MockServer, type Recorded, type Reply } from "../../huggingface/testing/index.js";
import { huggingfaceRouter, jsonBodyErrorHandler } from "./index.js";

const TOKEN = "hf_RouterSecretToken0123456789";
const log: Recorded[] = [];
let hub: MockServer;
let viewer: MockServer;
let server: http.Server;
let base = "";
const pool = memoryPool("");

async function call(method: string, path: string, body?: string, contentType = "application/json") {
  const response = await fetch(`${base}/api/admin${path}`, { method, headers: body === undefined ? {} : { "content-type": contentType }, body });
  const text = await response.text();
  return { status: response.status, text, json: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : null };
}

before(async () => {
  hub = await startMock(
    "hub",
    ({ url, headers }): Reply | undefined => {
      if (url.pathname === "/api/whoami-v2") {
        return headers.authorization === `Bearer ${TOKEN}`
          ? { status: 200, body: { name: "tester", orgs: [], auth: { accessToken: { role: "read" } } } }
          : { status: 401, headers: { "x-error-message": `bad credentials ${String(headers.authorization)}` }, body: { error: "bad" } };
      }
      if (url.pathname === "/api/datasets/owner/missing") return { status: 404, headers: { "x-error-code": "RepoNotFound", "x-error-message": "Repository not found" }, body: {} };
      if (url.pathname === "/api/datasets/owner/gated") return { status: 200, body: { id: "owner/gated", sha: "g1", gated: "manual", private: false, siblings: [{ rfilename: "d.csv" }] } };
      if (url.pathname === "/datasets/owner/gated/resolve/g1/d.csv") return { status: 403, headers: { "x-error-code": "GatedRepo", "x-error-message": "Your request to access dataset owner/gated is awaiting a review" }, body: {} };
      if (url.pathname === "/api/datasets") return { status: 200, body: [{ id: "owner/a", tags: ["license:mit"] }] };
      return undefined;
    },
    log
  );
  viewer = await startMock("viewer", () => ({ status: 401, headers: { "x-error-code": "ExternalUnauthenticatedError" }, body: { error: "no" } }), log);
  const hf = createHfClient(pool, { hubUrl: hub.url, viewerUrl: viewer.url, retries: 0 });
  const app = express();
  const admin = express.Router();
  admin.use(express.json());
  admin.use(jsonBodyErrorHandler);
  admin.use(huggingfaceRouter(pool, hf));
  app.use("/api/admin", admin);
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await Promise.all([hub.close(), viewer.close()]);
});

describe("허깅페이스 관리 API", () => {
  it("저장 · 확인 · 삭제가 되고 어떤 응답 · 로그에도 토큰 값이 없다", async () => {
    const output = captureOutput();
    const bodies: string[] = [];
    try {
      const empty = await call("GET", "/settings/huggingface");
      assert.deepEqual(empty.json, { hasToken: false, updatedAt: null });
      assert.deepEqual((await call("POST", "/settings/huggingface/verify")).json, { ok: false, error: "no-token" });

      const saved = await call("PUT", "/settings/huggingface", JSON.stringify({ token: TOKEN }));
      bodies.push(saved.text);
      assert.equal(saved.status, 200);
      assert.equal(saved.json.hasToken, true);
      assert.equal(pool.state.token, TOKEN);

      const read = await call("GET", "/settings/huggingface");
      bodies.push(read.text);
      assert.equal(read.json.hasToken, true);
      assert.deepEqual(Object.keys(read.json).sort(), ["hasToken", "updatedAt"]);

      const verified = await call("POST", "/settings/huggingface/verify");
      bodies.push(verified.text);
      assert.deepEqual(verified.json, { ok: true, name: "tester", role: "read", orgs: [] });
      assert.equal(log.find((entry) => entry.url === "/api/whoami-v2")?.authorization, `Bearer ${TOKEN}`);

      // 빈 토큰 PUT 은 유지
      bodies.push((await call("PUT", "/settings/huggingface", JSON.stringify({ token: "" }))).text);
      assert.equal(pool.state.token, TOKEN);

      // 형식 오류: 입력값을 되돌려 주지 않는다
      const invalid = await call("PUT", "/settings/huggingface", JSON.stringify({ token: `${TOKEN} extra` }));
      bodies.push(invalid.text);
      assert.deepEqual([invalid.status, invalid.json], [400, { error: "invalid-body" }]);
      const unknownField = await call("PUT", "/settings/huggingface", JSON.stringify({ token: TOKEN, echo: TOKEN }));
      bodies.push(unknownField.text);
      assert.equal(unknownField.status, 400);

      // 깨진 JSON(토큰 포함): 파서 오류 메시지가 입력을 담아도 응답 · 로그로 나가지 않는다
      const broken = await call("PUT", "/settings/huggingface", `{"token": "${TOKEN}"`);
      bodies.push(broken.text);
      assert.deepEqual([broken.status, broken.json], [400, { error: "invalid-body" }]);
      const brokenBare = await call("PUT", "/settings/huggingface", `${TOKEN}`);
      bodies.push(brokenBare.text);
      assert.equal(brokenBare.status, 400);

      // 철회된 토큰: 서버가 토큰을 되울려도 응답에 없다
      pool.state.token = "hf_RevokedRouterToken0123456789";
      const revoked = await call("POST", "/settings/huggingface/verify");
      bodies.push(revoked.text);
      assert.deepEqual(revoked.json, { ok: false, error: "invalid-token" });
      pool.state.token = TOKEN;

      const cleared = await call("PUT", "/settings/huggingface", JSON.stringify({ clear: true }));
      bodies.push(cleared.text);
      assert.equal(cleared.json.hasToken, false);
      assert.equal(pool.state.token, "");
    } finally {
      output.restore();
    }
    const everything = bodies.join("\n") + output.text();
    for (const token of [TOKEN, "hf_RevokedRouterToken0123456789"]) assert.ok(!everything.includes(token), "토큰 노출");
    // Node 의 JSON.parse 오류는 입력 앞 10자 안팎을 담는다(`..."{"token": hf_RouterS"...`). 처리기 없이 붙이면 이 앞부분이 응답 · stderr 로 나간다.
    assert.ok(!everything.includes(TOKEN.slice(0, 8)), "토큰 앞부분 노출");
    assert.ok(!everything.includes("SecretToken"));
  });

  it("탐색 오류는 구분된 코드와 상태로 돌려준다", async () => {
    pool.state.token = TOKEN;
    const missing = await call("GET", "/hf/splits?dataset=owner/missing");
    assert.deepEqual([missing.status, missing.json.error], [404, "not-found"]);
    const gated = await call("GET", "/hf/preview?dataset=owner/gated&config=default&split=train");
    assert.deepEqual([gated.status, gated.json.error, gated.json.access], [403, "gated", "pending"]);
    const bad = await call("GET", "/hf/splits?dataset=../etc/passwd");
    assert.deepEqual([bad.status, bad.json], [400, { error: "invalid-query" }]);
    const longRevision = await call("GET", `/hf/splits?dataset=owner/missing&revision=${"a".repeat(201)}`);
    assert.deepEqual([longRevision.status, longRevision.json], [400, { error: "invalid-query" }]);
    const noSplit = await call("GET", "/hf/preview?dataset=owner/gated&config=default");
    assert.equal(noSplit.status, 400);
    const search = await call("GET", "/hf/search?q=a&limit=999");
    assert.equal(search.json.items[0].license, "mit");
    assert.match(log.filter((entry) => entry.url.startsWith("/api/datasets?")).at(-1)?.url ?? "", /limit=50/);
    for (const body of [missing.text, gated.text, search.text]) assert.ok(!body.includes(TOKEN));
    pool.state.token = "";
  });
});
