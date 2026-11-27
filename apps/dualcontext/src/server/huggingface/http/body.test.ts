import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { HfError } from "../errors/index.js";
import { encodePath, encodeSegment } from "../hub/parse.js";
import { modelJson } from "../hub/index.js";
import { abortableSleep, createHfHttp } from "./index.js";
import { readCapped, readJsonCapped } from "./body.js";

/** Content-Length 없이 조각으로 흘리는 본문. */
function chunked(parts: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of parts) controller.enqueue(encoder.encode(part));
        controller.close();
      }
    })
  );
}

test("본문 상한: Content-Length 가 넘으면 읽기 전에, 없으면 실제로 읽은 바이트가 넘는 순간 HfError(upstream)", async () => {
  const declared = new Response("x".repeat(10), { headers: { "content-length": "10" } });
  await assert.rejects(readCapped(declared, 9), (error: unknown) => error instanceof HfError && error.code === "upstream" && /10 bytes, limit 9/.test(error.message));
  await assert.rejects(readCapped(chunked(["aaaa", "aaaa", "a"]), 8), (error: unknown) => error instanceof HfError && /more than 8/.test(error.message));
  assert.deepEqual(await readJsonCapped(chunked(['{"a"', ":1}"]), 8), { a: 1 });
  assert.equal(new TextDecoder().decode(await readCapped(chunked(["aaaa", "bbbb"]), 6, { truncate: true })), "aaaabb");
});

test("HF JSON 상한: http.json 과 modelJson(tokenizer.json) 은 상한을 넘는 응답(Content-Length 없음)을 거부한다", async () => {
  const big = JSON.stringify({ model: { vocab: "v".repeat(2048) } });
  const server: Server = createServer((request, response) => {
    if (request.url?.endsWith("/tokenizer.json")) {
      // 상한(64MB)을 넘는 Content-Length 를 선언하고 본문은 조금만 보낸 뒤 끊는다: 본문을 받기 전에 거부해야 한다.
      response.writeHead(200, { "content-type": "application/json", "content-length": String(70 * 1024 * 1024) });
      response.write("{");
      setTimeout(() => response.destroy(), 50);
      return;
    }
    response.writeHead(200, { "content-type": "application/json", "transfer-encoding": "chunked" });
    response.write(big.slice(0, 1000));
    response.end(big.slice(1000));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const http = createHfHttp({ authOrigins: [], userAgent: "t", retries: 0, retryBaseMs: 1, retryCapMs: 1, maxRedirects: 1, sleep: abortableSleep }, async () => "");
    await assert.rejects(http.json(`${base}/x`, "hub", { maxBytes: 1024 }), (error: unknown) => error instanceof HfError && /too large/.test(error.message));
    assert.equal(((await http.json(`${base}/x`, "hub")) as { model: { vocab: string } }).model.vocab.length, 2048);
    await assert.rejects(modelJson({ http, hubUrl: base }, "org/model", "tokenizer.json"), (error: unknown) => error instanceof HfError && /too large \(73400320 bytes, limit 67108864\)/.test(error.message));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("HF 경로 조각: . · .. 조각은 거부(config · split · 파일 경로 · revision), 그 밖은 인코딩", () => {
  for (const bad of ["..", ".", "a/../b", "default/./train"]) assert.throws(() => encodePath(bad), (error: unknown) => error instanceof HfError && error.code === "bad-request", bad);
  assert.throws(() => encodeSegment(".."), HfError);
  assert.equal(encodePath("default/train/0000.parquet"), "default/train/0000.parquet");
  assert.equal(encodePath("a b/%2e%2e"), "a%20b/%252e%252e");
  assert.equal(encodeSegment("refs/convert/parquet"), "refs%2Fconvert%2Fparquet");
});
