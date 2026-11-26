import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type pg from "pg";
import { sumTally } from "dualcontext_domain/common";
import { createModelClient, defaultChatControl } from "../../model/index.js";
import { createTaskQueue } from "../../queue/index.js";
import { countTokens } from "../counter/index.js";
import { chatTokens, embeddingTokens, serverOf } from "../measure/index.js";
import { usageScope, withUsage } from "../scope/index.js";
import { createLedger } from "./index.js";

const event = (body: object) => `data: ${JSON.stringify(body)}\n\n`;

/** 추론 서버 흉내. 프롬프트에 따라 usage 를 주거나 안 주거나, 첫 시도를 503 으로 거절한다. */
async function withServer(run: (pool: pg.Pool, bodies: Record<string, any>[]) => Promise<void>) {
  const bodies: Record<string, any>[] = [];
  let busy = 0;
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw);
      bodies.push(body);
      if (req.url?.endsWith("/embeddings")) {
        res.writeHead(200, { "content-type": "application/json" });
        const usage = body.input[0] === "사용량" ? { usage: { prompt_tokens: 77 } } : {};
        return res.end(JSON.stringify({ data: body.input.map((_text: string, index: number) => ({ index, embedding: [1] })), ...usage }));
      }
      const prompt: string = body.messages[0].content;
      if (prompt === "바쁨" && busy++ === 0) {
        res.writeHead(503);
        return res.end("busy");
      }
      if (prompt === "옛서버" && body.stream_options) {
        res.writeHead(400);
        return res.end("unknown field stream_options");
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(event({ choices: [{ delta: { reasoning_content: "생각 중" } }] }));
      res.write(event({ choices: [{ delta: { content: "답변" }, finish_reason: "stop" }] }));
      if (prompt.startsWith("서버값")) res.write(event({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 40, completion_tokens_details: { reasoning_tokens: 30 } } }));
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const pool = { query: async () => ({ rows: [{ embedding_base_url: baseUrl, embedding_model: "em", embedding_api_key: "", chat_base_url: baseUrl, chat_model: "cm", chat_api_key: "" }] }) } as unknown as pg.Pool;
  try {
    await run(pool, bodies);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const control = { ...defaultChatControl, retryBaseMs: 5, chatWorkers: 2, embedWorkers: 2 };

test("서버 usage 가 있으면 그 값, 없으면 토크나이저 값이 장부에 단계 · 노드별로 쌓인다", async () => {
  await withServer(async (pool, bodies) => {
    const model = createModelClient(pool, "", control);
    const ledger = createLedger();
    const reported = await withUsage({ ledger, node: "item:i1", stage: "writer" }, () => model.chatDetailed("서버값 질문"));
    assert.deepEqual(bodies[0].stream_options, { include_usage: true });
    assert.deepEqual([reported.tokens?.source, reported.tokens?.input, reported.tokens?.output, reported.tokens?.reasoning], ["server", 100, 40, 30]);
    assert.equal(reported.tokens?.estimatedInput, countTokens("서버값 질문"));

    const guessed = await withUsage({ ledger, node: "analyze", stage: "analyze" }, () => model.chatDetailed("어림 질문"));
    assert.equal(guessed.tokens?.source, "estimate");
    assert.equal(guessed.tokens?.input, countTokens("어림 질문"));
    assert.equal(guessed.tokens?.output, countTokens("답변") + countTokens("생각 중"));

    await withUsage({ ledger, stage: "run-search" }, () => model.embed(["사용량"]));
    await withUsage({ ledger, stage: "run-search" }, () => model.embed(["어림", "둘"]));

    const { entries } = ledger.snapshot();
    const find = (node: string, stage: string) => entries.find((entry) => entry.node === node && entry.stage === stage);
    assert.deepEqual([find("item:i1", "writer")?.input, find("item:i1", "writer")?.measured], [100, 1]);
    // 요청마다 그때의 서버 · 모델이 남고 채팅과 임베딩은 따로다.
    const { requests } = ledger.snapshot();
    assert.deepEqual(requests.map((request) => [request.seq, request.kind, request.model, request.source]), [[1, "chat", "cm", "server"], [2, "chat", "cm", "estimate"], [3, "embedding", "em", "server"], [4, "embedding", "em", "estimate"]]);
    assert.ok(requests.every((request) => /^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(request.server)));
    assert.equal(reported.model, "cm");
    assert.equal(find("analyze", "analyze")?.measured, 0);
    const embedding = find("query", "run-search");
    assert.deepEqual([embedding?.calls, embedding?.measured, embedding?.input], [2, 1, 77 + countTokens("어림") + countTokens("둘")]);
    await model.close();
  });
});

test("거절당한 시도는 호출 수에만 남고(토큰 0), 재시도 성공이 토큰을 가진다", async () => {
  await withServer(async (pool) => {
    const model = createModelClient(pool, "", control);
    const ledger = createLedger();
    await withUsage({ ledger, node: "classic", stage: "writer" }, () => model.chat("바쁨"));
    const total = sumTally(ledger.snapshot().entries);
    assert.deepEqual([total.calls, total.failed, total.input], [2, 1, countTokens("바쁨")]);
    await model.close();
  });
});

test("stream_options 를 모르는 서버에는 빼고 다시 보낸다", async () => {
  await withServer(async (pool, bodies) => {
    const model = createModelClient(pool, "", control);
    assert.equal(await model.chat("옛서버"), "답변");
    assert.equal(bodies.length, 2);
    assert.equal(bodies[1].stream_options, undefined);
    await model.close();
  });
});

test("동시에 도는 두 실행의 요청은 일꾼을 나눠 써도 각자의 장부에만 적힌다", async () => {
  await withServer(async (pool) => {
    const model = createModelClient(pool, "", { ...control, chatWorkers: 1 });
    const ledgers = [createLedger(), createLedger()];
    await Promise.all(ledgers.map((ledger, run) => withUsage({ ledger, node: `item:i${run}`, stage: "writer" }, () => Promise.all([model.chat(`a${run}`), model.chat(`b${run}`)]))));
    for (const [run, ledger] of ledgers.entries()) {
      assert.deepEqual(ledger.snapshot().entries.map((entry) => [entry.node, entry.calls]), [[`item:i${run}`, 2]]);
    }
    await model.close();
  });
});

test("작업 큐는 접수한 쪽의 꼬리표로 일을 돌린다(소비자의 문맥이 아니다)", async () => {
  const queue = createTaskQueue<null, string | undefined>({ workers: 1, attempt: async () => usageScope().node });
  const nodes = await Promise.all(["a", "b", "c"].map((node) => withUsage({ node }, () => queue.submit(null))));
  assert.deepEqual(nodes, ["a", "b", "c"]);
  assert.equal(await queue.submit(null), undefined);
  await queue.close();
});

test("글이 있는데 서버가 0 이라고 하면 보고가 아니라 어림으로 센다", () => {
  const embedding = embeddingTokens(["장비 보증 기간"], { prompt_tokens: 0 });
  assert.deepEqual([embedding.source, embedding.input], ["estimate", countTokens("장비 보증 기간")]);
  const chat = chatTokens("질문", "답변", "", { prompt_tokens: 0, completion_tokens: 0 });
  assert.deepEqual([chat.source, chat.input, chat.output], ["estimate", countTokens("질문"), countTokens("답변")]);
  assert.equal(embeddingTokens([""], { prompt_tokens: 0 }).source, "server");
});

test("서버 주소는 계정 정보 · 쿼리를 버리고 남긴다", () => {
  assert.equal(serverOf("https://user:secret@example.test:9000/v1/?key=abc"), "https://example.test:9000/v1");
});

test("바뀐 서버 · 모델은 다른 항목이 된다", async () => {
  await withServer(async (pool) => {
    const model = createModelClient(pool, "", control);
    const ledger = createLedger();
    const ai = await model.settings();
    await withUsage({ ledger, stage: "writer" }, () => model.chat("a"));
    await withUsage({ ledger, stage: "writer" }, () => model.pinned({ ...ai, chat: { ...ai.chat, model: "other" } }).chat("b"));
    assert.deepEqual(ledger.snapshot().entries.map((entry) => entry.model), ["cm", "other"]);
    await model.close();
  });
});

test("자료는 조사원마다 한 번, 닫힌 장부의 기록은 버린다", () => {
  const ledger = createLedger();
  const pair = { researcher: "R", procedure: null, materialCount: 1, materials: [{ title: "제목", text: "본문" }], procedureRouting: "none" };
  ledger.materials("classic", [pair, { ...pair, procedure: "P" }]);
  ledger.context("classic", "컨텍스트");
  ledger.final("컨텍스트");
  ledger.close();
  ledger.final("다른 글 더 길게");
  const usage = ledger.snapshot();
  assert.deepEqual(usage.materials, [{ node: "classic", researcher: "R", count: 1, tokens: countTokens("제목\n본문"), chars: 5 }]);
  assert.deepEqual(usage.context, usage.contexts.classic);
});

test("장부: 라우터 갈래가 다른 요청은 따로 쌓이고, 같은 (노드, 갈래)의 판정은 마지막 것만 남는다. 닫은 뒤의 판정은 버린다", () => {
  const ledger = createLedger();
  const request = { node: "item:i1", stage: "researcher-routing", kind: "chat", server: "s", model: "m", ok: true, input: 10, output: 1, reasoning: 0, estimatedInput: 10, estimatedOutput: 1, source: "server", ms: 1 } as const;
  ledger.record({ ...request, router: "전역" });
  ledger.record({ ...request, router: "코드" });
  ledger.record({ ...request, router: "코드" });
  ledger.route({ node: "item:i1", router: "코드", candidates: 4, selected: 0 });
  ledger.route({ node: "item:i1", router: "코드", candidates: 4, selected: 2 });
  ledger.close();
  ledger.route({ node: "item:i2", router: "코드", candidates: 4, selected: 1 });
  const { entries, routes } = ledger.snapshot();
  assert.deepEqual(entries.map((entry) => [entry.router, entry.calls]), [["전역", 1], ["코드", 2]]);
  assert.deepEqual(routes, [{ node: "item:i1", router: "코드", candidates: 4, selected: 2 }]);
});
