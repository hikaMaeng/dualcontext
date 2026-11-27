// 인수 검증 시나리오 공통: 관리 API 호출 · 저장된 조사원을 초안으로 · 점검 작업 대기 · 결과 기록.
// 대상은 격리 임시 인스턴스(dsacc-*)다. 운영 인스턴스(18081)에는 이 파일의 쓰기 함수를 쓰지 않는다.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const outDir = fileURLToPath(new URL("./out/", import.meta.url));
mkdirSync(outDir, { recursive: true });

export function client(origin) {
  if (/:18081\b/.test(origin)) throw new Error("refusing to write to the production instance (18081)");
  const admin = `${origin}/api/admin`;
  async function api(path, { method = "GET", body, raw, type } = {}) {
    const response = await fetch(`${admin}${path}`, {
      method,
      headers: raw !== undefined ? { "content-type": type ?? "application/octet-stream" } : body !== undefined ? { "content-type": "application/json" } : {},
      body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined
    });
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 500) }; }
    return { status: response.status, json };
  }
  return { api, admin };
}

export async function draftOf(api, id, patch = {}) {
  const { json } = await api("/researchers");
  const r = json.find((item) => item.id === id);
  if (!r) throw new Error(`researcher ${id} not found`);
  return { id: r.id, name: r.name, description: r.description, keywords: r.keywords, type: r.type, config: r.config, groupId: r.groupId, enabled: r.enabled, router: r.router, routing: r.routing ?? null, ...patch };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 점검 작업을 시작하고 끝날 때까지 기다린다(상한 limitMs). */
export async function runCheck(api, body, limitMs = 45 * 60_000) {
  const estimate = await api("/authoring/checks/estimate", { method: "POST", body });
  const started = await api("/authoring/checks", { method: "POST", body });
  if (started.status !== 202) throw new Error(`check start ${started.status} ${JSON.stringify(started.json)}`);
  const id = started.json.id;
  const until = Date.now() + limitMs;
  for (;;) {
    const { json } = await api(`/authoring/checks/${id}`);
    if (["done", "failed", "cancelled"].includes(json.status)) return { estimate: estimate.json, check: json };
    if (Date.now() > until) throw new Error(`check ${id} timed out (${json.status} ${JSON.stringify(json.progress)})`);
    await sleep(3000);
  }
}

export function save(name, data) {
  const file = `${outDir}${name}`;
  writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

export const results = [];
export function verdict(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === undefined ? "" : JSON.stringify(detail).slice(0, 600)}`);
}
