// 토큰 계측 검증(격리 시험 인스턴스 전용): 가짜 모델 서버를 띄우고, 배포한 이미지로 뜬 인스턴스에서 실행한 뒤
// 서버 장부(usage)를 **가짜 서버가 실제로 보낸 값**과, 어림 호출은 **원본 토크나이저**(@huggingface/tokenizers)와 대조한다.
// 사용: node test/20261125/tokens/run.mjs http://127.0.0.1:18199   (컨테이너 이름 dualcontext-tokens-test)
// 결과: test/20261125/tokens/verify/result.json
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";

const origin = process.argv[2];
if (!origin || origin.includes(":18081")) throw new Error("격리 인스턴스 주소가 필요하다(실사용 배포에는 실행하지 않는다)");
const container = "dualcontext-tokens-test";
const stubPort = 18198;
const base = `${origin}/api/admin`;

const require = createRequire(new URL("../../../packages/tokenizer/package.json", import.meta.url));
const { Tokenizer } = require("@huggingface/tokenizers");
const snapshots = `${homedir()}/.cache/huggingface/hub/models--Qwen--Qwen3.5-0.8B/snapshots`;
const oracle = new Tokenizer(JSON.parse(readFileSync(`${snapshots}/${readdirSync(snapshots)[0]}/tokenizer.json`, "utf8")), {});
const count = (text) => (text === "" ? 0 : oracle.encode(text, { add_special_tokens: false }).ids.length);

// ── 가짜 모델 서버: 답변(answer) 호출만 usage 를 주지 않는다(어림 경로). 첫 질의 분석 요청은 503 으로 한 번 거절한다.
const quote = "보증 기간은 구입일로부터 3 년이며";
const between = (text, name) => new RegExp(`<<<${name}\\n([\\s\\S]*?)\\n${name}>>>`).exec(text)?.[1] ?? "";
let refused = false;
let evaluations = 0;
/** 가짜 서버가 처리한 요청 원장: 검증의 외부 기준. */
const served = [];
function reply(prompt) {
  if (prompt.includes("핵심 컨텍스트(배경 지식 · 자료 묶음)")) return ["analyze", JSON.stringify({ items: [{ name: "보증 기간 판단", description: "장비 보증 기간 판단" }, { name: "보증 연장 비용", description: "장비 보증 연장 비용 판단" }] })];
  if (prompt.includes("사전 컨텍스트를 찾는다")) {
    const item = between(prompt, "ITEM");
    return ["prerequisites", JSON.stringify({ needs: /판단|비용/.test(item) && !item.startsWith("보증 조건") ? [{ name: "보증 조건", description: "장비 보증 조건" }] : [] })];
  }
  if (prompt.includes("같은 내용을 가리키는 것을 묶고")) return ["dedupe", '{"groups":[],"existing":{}}'];
  if (prompt.includes("너는 컨텍스트 점검자다")) {
    const found = { fact: "보증 기간", source: 0, quote, volatile: false };
    return ["assess", JSON.stringify({ facts: between(prompt, "ITEM").startsWith("보증 연장 비용") ? [found, { fact: "보증 연장 비용", source: null, quote: null, volatile: false }] : [found] })];
  }
  if (prompt.includes("새 조사 없이, 이미 받은 자료만으로")) return ["synthesize", "합성 컨텍스트: 보증 기간은 구입일로부터 3년이다."];
  if (prompt.includes("너는 답변 평가자다")) {
    evaluations += 1;
    return ["evaluate", JSON.stringify(evaluations === 1 ? { score: 40, reason: "부족", missing: [{ name: "보증 접수 방법", description: "장비 보증 접수 방법" }] } : { score: 95, reason: "충분", missing: [] })];
  }
  if (prompt.startsWith("다음 질문에 답하라") || prompt.startsWith("아래 참고 자료는")) return ["answer", "가짜 답변: 보증 기간은 3년이다."];
  if (prompt.includes("라우터다")) {
    const id = /(?:^|\n)\D{0,8}(\d+)[^\n]*시험 보증 문서/.exec(prompt)?.[1];
    return ["route", id ? `[${id}]` : "[]"];
  }
  if (prompt.startsWith("너는 라이터다")) return ["writer", `작성 컨텍스트: ${quote} 보증 연장은 서비스 센터에 접수한다.`];
  return ["other", "[]"];
}
const stub = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    const input = body ? JSON.parse(body) : {};
    if (request.url.endsWith("/embeddings")) {
      const texts = [input.input].flat();
      served.push({ kind: "embedding", status: 200, reported: false, input: texts.reduce((sum, text) => sum + count(text), 0), output: 0, reasoning: 0 });
      const data = texts.map((text, index) => ({ index, embedding: Array.from({ length: 768 }, (_, i) => (i === (String(text).includes("보증") ? 0 : 1) ? 1 : 0)) }));
      response.writeHead(200, { "content-type": "application/json" });
      return response.end(JSON.stringify({ data }));
    }
    const prompt = input.messages?.[0]?.content ?? "";
    if (!refused && prompt.includes("핵심 컨텍스트(배경 지식 · 자료 묶음)")) {
      refused = true;
      served.push({ kind: "analyze", status: 503, reported: false, input: 0, output: 0, reasoning: 0 });
      response.writeHead(503);
      return response.end("busy");
    }
    const [kind, content] = reply(prompt);
    const thought = "생각: 자료를 확인한다.";
    const reported = kind !== "answer";
    // 서버 값은 토크나이저와 일부러 다른 수(글자 수)로 만들어, 장부가 어느 쪽을 썼는지 드러나게 한다.
    const entry = reported
      ? { kind, status: 200, reported, input: prompt.length, output: content.length + thought.length, reasoning: thought.length }
      : { kind, status: 200, reported, input: count(prompt), output: count(content) + count(thought), reasoning: count(thought) };
    served.push({ ...entry, asked: Boolean(input.stream_options?.include_usage) });
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (payload) => response.write(`data: ${JSON.stringify(payload)}\n\n`);
    send({ choices: [{ delta: { reasoning_content: thought } }] });
    send({ choices: [{ delta: { content }, finish_reason: "stop" }] });
    if (reported) send({ choices: [], usage: { prompt_tokens: entry.input, completion_tokens: entry.output, completion_tokens_details: { reasoning_tokens: entry.reasoning } } });
    response.end("data: [DONE]\n\n");
  });
});
await new Promise((resolve) => stub.listen(stubPort, "127.0.0.1", resolve));

const call = async (method, path, body) => {
  const response = await fetch(base + path, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(120_000) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} ${response.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};
const checks = [];
const check = (name, actual, expected) => checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const sum = (list, key) => list.reduce((total, entry) => total + entry[key], 0);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  // ── 준비: 조사원은 시험 폴더 조사원 하나만 남긴다.
  execFileSync("docker", ["exec", container, "sh", "-c", 'mkdir -p "$DUALCONTEXT_DATA_DIR/gapdocs" && printf "%s\\n" "장비 보증 안내. 보증 기간은 구입일로부터 3년이며 보증 연장은 서비스 센터에 접수한다." > "$DUALCONTEXT_DATA_DIR/gapdocs/warranty.md"']);
  // 기본 조립(템플릿) 라이터는 모델을 부르지 않는다. LLM 라이터를 켜서 writer 단계도 계측되게 한다.
  await call("POST", "/writers/2/activate");
  const endpoint = { baseUrl: `http://host.docker.internal:${stubPort}/v1`, model: "stub" };
  await call("PUT", "/ai-server", { embedding: endpoint, chat: endpoint });
  const existing = await call("GET", "/researchers");
  for (const researcher of existing.researchers ?? existing) await call("DELETE", `/researchers/${researcher.id}`);
  await call("POST", "/researchers", { name: "시험 보증 문서", description: "시험 보증 문서: 장비의 보증 기간과 보증 조건", keywords: ["보증"], type: "folder", config: { path: "gapdocs", topK: 3 }, enabled: true, procedureIds: [] });
  await wait(3000);

  const runOnce = async (name, body) => {
    served.length = 0;
    evaluations = 0;
    const { runId } = await call("POST", "/augment", body);
    let run;
    for (;;) {
      await wait(1500);
      run = await call("GET", `/runs/${runId}`);
      if (run.status !== "running") break;
    }
    await wait(1500);
    const usage = run.usage;
    check(`${name}: 실행 성공`, [run.status, run.error], ["ok", null]);
    for (const kind of ["chat", "embedding"]) {
      const mine = usage.entries.filter((entry) => entry.kind === kind);
      const theirs = served.filter((entry) => (entry.kind === "embedding") === (kind === "embedding"));
      for (const key of ["input", "output", "reasoning"]) check(`${name}: ${kind} ${key} 합 = 가짜 서버 원장`, sum(mine, key), sum(theirs, key));
      check(`${name}: ${kind} 요청 수`, sum(mine, "calls"), theirs.length);
      check(`${name}: ${kind} 실패 수`, sum(mine, "failed"), theirs.filter((entry) => entry.status !== 200).length);
      check(`${name}: ${kind} 서버 보고 수`, sum(mine, "measured"), theirs.filter((entry) => entry.reported).length);
    }
    check(`${name}: 모든 채팅 요청이 include_usage 를 요청`, served.filter((entry) => entry.asked === false).length, 0);
    check(`${name}: 최종 컨텍스트 토큰 = 원본 토크나이저`, usage.context?.tokens, count(run.context));
    check(`${name}: 컨텍스트가 비지 않음`, usage.context.tokens > 0, true);
    // 노드 문서의 호출 토큰: 호출마다 있고, 서버 값/어림이 가짜 서버 원장과 같은 집합이다.
    const calls = [];
    for (const key of run.nodes) {
      const node = await call("GET", `/runs/${runId}/nodes/${encodeURIComponent(key)}`);
      for (const field of ["calls", "prerequisitesCalls", "assessCalls", "synthesizeCalls"]) calls.push(...(node[field] ?? []).map((entry) => ({ key, ...entry })));
    }
    check(`${name}: 응답 받은 모든 노드 호출에 tokens`, calls.filter((entry) => entry.response !== null && !entry.tokens).length, 0);
    const pairs = (list) => list.map((entry) => `${entry.input}/${entry.output}`).sort();
    check(`${name}: 노드 호출의 입력/출력 = 가짜 서버 채팅 원장`, pairs(calls.filter((entry) => entry.tokens).map((entry) => entry.tokens)), pairs(served.filter((entry) => entry.kind !== "embedding" && entry.status === 200)));
    const list = await call("GET", "/runs?pageSize=5");
    const item = list.items.find((entry) => entry.id === runId);
    const listed = (kind, key) => sum(item.tokens.models.filter((model) => model.kind === kind), key);
    for (const kind of ["chat", "embedding"])
      for (const key of ["input", "output", "calls"]) check(`${name}: 목록의 ${kind} ${key}`, listed(kind, key), sum(usage.entries.filter((entry) => entry.kind === kind), key));
    check(`${name}: 목록 컨텍스트`, item.tokens.context, usage.context.tokens);
    // 요청 하나하나가 보낸 서버 · 모델을 가진다.
    check(`${name}: 요청 기록 수 = 가짜 서버 요청 수`, usage.requests.length, served.length);
    check(`${name}: 모든 요청의 서버 · 모델`, [...new Set(usage.requests.map((request) => `${request.model} @ ${request.server}`))], [`stub @ http://host.docker.internal:${stubPort}/v1`]);
    check(`${name}: 모든 노드 호출의 서버 · 모델`, calls.filter((entry) => entry.model !== "stub" || entry.server !== `http://host.docker.internal:${stubPort}/v1`).length, 0);
    return { runId, plan: run.plan?.mode ?? "classic", stop: run.plan?.stop ?? null, nodes: run.nodes, usage };
  };

  const query = "장비 보증 기간과 연장 비용은 어떻게 판단하나?";
  const classic = await runOnce("classic", { query, mode: "classic" });
  const planned = await runOnce("reevaluate", { query, mode: "reevaluate", plan: { gapCheck: "on", maxLevels: 2, maxNeedsPerItem: 2, maxItems: 5, reevaluate: { maxRounds: 1 } } });
  const stages = [...new Set(planned.usage.entries.map((entry) => entry.stage))].sort();
  for (const stage of ["analyze", "prerequisites", "assess", "synthesize", "researcher-routing", "writer", "answer", "evaluate", "run-search"]) check(`reevaluate: 단계 ${stage} 기록`, stages.includes(stage), true);
  check("reevaluate: 노드를 모르는 항목(other 단계) 없음", planned.usage.entries.filter((entry) => entry.stage === "other").length, 0);

  // ── MCP(내부 listener, 컨테이너 안): 응답 머리의 토큰 = 저장된 장부
  served.length = 0;
  const script = `fetch("http://127.0.0.1:18082/internal/augment",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({query:${JSON.stringify(query)},effort:"light"})}).then(r=>r.text()).then(t=>console.log(t))`;
  const child = await new Promise((resolve, reject) => import("node:child_process").then(({ execFile }) => execFile("docker", ["exec", container, "node", "-e", script], { encoding: "utf8" }, (error, stdout) => (error ? reject(error) : resolve(stdout)))));
  const reply2 = child.trim().split("\n").map((line) => JSON.parse(line)).find((line) => line.type === "result");
  const head = reply2.text.split("\n")[0];
  const field = (key) => Number(new RegExp(`${key}=(\\d+)`).exec(head)?.[1]);
  const body = reply2.text.slice(reply2.text.indexOf("\n---\n") + 5);
  check("MCP: context_tokens = 돌려받은 본문의 원본 토크나이저 값", field("context_tokens"), count(body));
  const chatServed = served.filter((entry) => entry.kind !== "embedding");
  check("MCP: input_tokens = 가짜 서버의 채팅 입력", field("input_tokens"), sum(chatServed, "input"));
  check("MCP: output_tokens = 가짜 서버의 채팅 출력", field("output_tokens"), sum(chatServed, "output"));
  check("MCP: embedding_tokens = 가짜 서버의 임베딩 입력", field("embedding_tokens"), sum(served.filter((entry) => entry.kind === "embedding"), "input"));

  // ── 라우팅 미리보기
  served.length = 0;
  const config = await call("GET", "/router");
  const preview = await call("POST", "/router/preview", { query: "보증 접수 방법", config, procedures: false });
  check("미리보기: 입력 합 = 가짜 서버 원장", sum(preview.usage.entries, "input"), sum(served, "input"));

  mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
  const image = execFileSync("docker", ["inspect", container, "--format", "{{.Image}}"], { encoding: "utf8" }).trim();
  const bundle = execFileSync("docker", ["exec", container, "sh", "-c", "sha256sum /app/dist/server/index.js /app/dist/server/tokenizer/qwen35.merges.gz"], { encoding: "utf8" }).trim().split("\n");
  const failed = checks.filter((entry) => !entry.ok);
  writeFileSync(new URL("./verify/result.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), origin, image, bundle, query, passed: checks.length - failed.length, failed: failed.length, checks, mcpHead: head, runs: { classic, planned } }, null, 2));
  console.log(`checks ${checks.length - failed.length}/${checks.length}`);
  for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual), "!=", JSON.stringify(entry.expected));
  console.log("runs", classic.runId, planned.runId, planned.stop, head);
  process.exitCode = failed.length > 0 ? 1 : 0;
} finally {
  stub.closeAllConnections();
  stub.close();
}
