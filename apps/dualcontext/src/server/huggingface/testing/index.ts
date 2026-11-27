// 시험 전용: 모의 허깅페이스 서버(Hub · datasets-server · CDN 을 서로 다른 포트 = 서로 다른 origin 으로)와 메모리 hf_settings.
// 실제 허깅페이스를 부르지 않는다. 응답 모양은 hub/parse.ts · viewer/parse.ts 머리말의 실제 응답을 따른다.
import http from "node:http";
import type { AddressInfo } from "node:net";
import type pg from "pg";

export type Recorded = { server: string; method: string; url: string; authorization: string | null; range: string | null };
export type Reply = { status: number; headers?: Record<string, string>; body?: string | Uint8Array | object };
export type Handler = (request: { method: string; url: URL; headers: http.IncomingHttpHeaders }) => Reply | undefined;

export type MockServer = { url: string; close: () => Promise<void> };

export async function startMock(name: string, handler: Handler, log: Recorded[]): Promise<MockServer> {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    log.push({ server: name, method: request.method ?? "GET", url: url.pathname + url.search, authorization: request.headers.authorization ?? null, range: (request.headers.range as string | undefined) ?? null });
    const reply = handler({ method: request.method ?? "GET", url, headers: request.headers }) ?? { status: 404, body: "no route" };
    const body = reply.body === undefined ? "" : typeof reply.body === "string" || reply.body instanceof Uint8Array ? reply.body : JSON.stringify(reply.body);
    response.writeHead(reply.status, { ...(typeof reply.body === "object" && !(reply.body instanceof Uint8Array) ? { "content-type": "application/json" } : {}), ...reply.headers });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      })
  };
}

/** hf_settings 한 행을 흉내 내는 pool(token 모듈의 세 SQL 만 안다). */
export function memoryPool(initial = ""): pg.Pool & { state: { token: string; updatedAt: Date | null } } {
  const state = { token: initial, updatedAt: initial ? new Date() : (null as Date | null) };
  const query = async (sql: string, params: unknown[] = []) => {
    if (/^select token from hf_settings/.test(sql)) return { rows: [{ token: state.token }] };
    if (/^select token <> ''/.test(sql)) return { rows: [{ has_token: state.token !== "", updated_at: state.updatedAt }] };
    if (/^insert into hf_settings/.test(sql)) {
      state.token = String(params[0]);
      state.updatedAt = new Date();
      return { rows: [] };
    }
    throw new Error(`unexpected sql: ${sql}`);
  };
  return { query, state } as unknown as pg.Pool & { state: typeof state };
}

/** 시험 동안 console · stdout · stderr 에 나간 글을 모은다. */
export function captureOutput(): { text: () => string; restore: () => void } {
  const chunks: string[] = [];
  const originals = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  const out = process.stdout.write.bind(process.stdout);
  const err = process.stderr.write.bind(process.stderr);
  for (const key of Object.keys(originals) as (keyof typeof originals)[]) console[key] = (...args: unknown[]) => void chunks.push(args.map(String).join(" "));
  process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => (chunks.push(String(chunk)), out(chunk as string, ...(rest as []))) ) as typeof process.stdout.write;
  process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => (chunks.push(String(chunk)), err(chunk as string, ...(rest as [])))) as typeof process.stderr.write;
  return {
    text: () => chunks.join("\n"),
    restore: () => {
      Object.assign(console, originals);
      process.stdout.write = out;
      process.stderr.write = err;
    }
  };
}
