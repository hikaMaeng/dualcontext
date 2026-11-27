import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import type { Deps } from "../../augment/index.js";
import type { CheckRunner } from "../../authoring/check/index.js";
import type { DatasetContext } from "../../datasets/types.js";
import type { ModelClient } from "../../model/index.js";
import { authoringAssistRouter } from "./index.js";

const draft = { id: null, name: "웹", description: "", keywords: [], type: "duckduckgo", config: {}, groupId: 1, enabled: true, router: null };

async function serve(answer: string, rows: (sql: string) => unknown[] = () => []) {
  const pool = { query: async (sql: string) => ({ rows: rows(sql) }) };
  const model = { chat: async () => answer } as unknown as ModelClient;
  const deps = { pool, model, dataDir: "/x" } as unknown as Deps;
  const datasets = { pool, model, dataDir: "/x" } as unknown as DatasetContext;
  const checks = { get: async () => null } as unknown as CheckRunner;
  const server = express().use(express.json()).use("/api/admin", authoringAssistRouter(deps, datasets, checks)).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin`;
  const call = async (path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("관리 API: 프로필(웹 검색은 건너뜀 + usage), 본문 오류 400, 점검 없음 404, 모델 형식 오류 502 model-format, 조사원 없음 404", async () => {
  const { call, close } = await serve("형식 없는 답");
  try {
    const profile = await call("/authoring/profile", { draft });
    assert.equal(profile.status, 200);
    assert.equal(profile.body.skipped, "unsupported-type");
    assert.ok(Array.isArray(profile.body.usage?.entries), "토큰 장부가 응답에 실린다");
    assert.equal((await call("/authoring/profile", { draft: { ...draft, type: "unknown" } })).status, 400);
    assert.equal((await call("/authoring/suggest", { mode: "improve", draft, checkId: 3 })).status, 404);
    assert.equal((await call("/authoring/suggest", { mode: "improve", draft })).status, 400, "improve 는 checkId 가 필요하다");
    const failed = await call("/authoring/queries/generate", {
      draft,
      positive: 2,
      neighbor: 0,
      profile: { source: "chunks", topics: [], terms: [], titles: [], languages: [], period: null, samples: [{ kind: "chunk", ref: "1", excerpt: "본문" }], skipped: null }
    });
    assert.equal(failed.status, 502);
    assert.equal(failed.body.code, "model-format");
    assert.equal((await call("/authoring/stats?researcherId=9")).status, 404);
    assert.equal((await call("/authoring/stats?researcherId=abc")).status, 400);
  } finally {
    await close();
  }
});
