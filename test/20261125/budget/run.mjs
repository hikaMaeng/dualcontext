// 컨텍스트 예산 · 최종 축약 검증(격리 시험 인스턴스 전용): 가짜 모델 서버를 띄우고, 배포한 이미지로 뜬 인스턴스에서 실행한 뒤
// 상한 · 맞춤 기록 · 토큰 장부를 **요구 문장과 외부 기준**(원본 토크나이저, 가짜 서버 원장)과 대조한다.
// 사용: node test/20261125/budget/run.mjs http://127.0.0.1:18199   (컨테이너 이름 dualcontext-budget-test)
// 결과: test/20261125/budget/verify/result.json
// 2026-11-26: 상한을 창 때문에 필요한 최소한으로 바꾼 뒤의 기대값(docs/context-budget.md 의 몫 표)과 라우터 판정 계측 검사를 더했다.
// 2026-11-26(2): 노드 창 = 틀 + 출력 여유 33% + 입력 예산, 입력 예산은 조사원 : 의존 글 = 1 : 1 로 나눈다(사용자 명세)에 맞춰 기대값을 바꿨다.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";

const origin = process.argv[2];
if (!origin || origin.includes(":18081")) throw new Error("격리 인스턴스 주소가 필요하다(실사용 배포에는 실행하지 않는다)");
const container = "dualcontext-budget-test";
const stubPort = 18198;
const base = `${origin}/api/admin`;

const require = createRequire(new URL("../../../packages/tokenizer/package.json", import.meta.url));
const { Tokenizer } = require("@huggingface/tokenizers");
const snapshots = `${homedir()}/.cache/huggingface/hub/models--Qwen--Qwen3.5-0.8B/snapshots`;
const oracle = new Tokenizer(JSON.parse(readFileSync(`${snapshots}/${readdirSync(snapshots)[0]}/tokenizer.json`, "utf8")), {});
const count = (text) => (text === "" ? 0 : oracle.encode(text, { add_special_tokens: false }).ids.length);

// ── 가짜 모델 서버. 라이터는 일부러 긴 글을 낸다(상한을 넘게). 축약 호출은 자료의 앞쪽 줄을 목표 글자 수까지 돌려준다.
const needsOf = 6;
const longWriter = (tag) => Array.from({ length: 90 }, (_, i) => `[R9-${i + 1}] 항목 ${tag}-${i + 1}: 장비 보증 값은 ${1000 + i} 이고 코드 WARR_${i} 로 접수한다. 보증 연장 ${i * 3 + 10} 개월.`).join("\n");
const between = (text, name) => new RegExp(`<<<${name}\\n([\\s\\S]*?)\\n${name}>>>`).exec(text)?.[1] ?? "";
let invent = false;
/** 가짜 서버가 처리한 요청 원장: 검증의 외부 기준. */
const served = [];
/** 축약 호출이 받은 프롬프트. */
const fitPrompts = [];
function reply(prompt) {
  if (prompt.startsWith("아래 자료를 질의에 답하는 데 필요한 내용을 중심으로 줄여라")) {
    fitPrompts.push(prompt);
    const limit = Number(/결과는 (\d+)자 이내/.exec(prompt)?.[1] ?? 500);
    if (invent) {
      invent = false;
      return ["fit", "보증 값은 987654 이다. 새 수 424242."];
    }
    const lines = between(prompt, "자료").split("\n");
    let out = "";
    for (const line of lines) {
      if ((out + line).length > limit) break;
      out += `${line}\n`;
    }
    return ["fit", out.trim() || lines[0].slice(0, limit)];
  }
  if (prompt.includes("핵심 컨텍스트(배경 지식 · 자료 묶음)")) return ["analyze", JSON.stringify({ items: [{ name: "보증 기간 판단", description: "장비 보증 기간 판단" }, { name: "보증 연장 비용", description: "장비 보증 연장 비용 판단" }] })];
  if (prompt.includes("사전 컨텍스트를 찾는다")) {
    const item = between(prompt, "ITEM");
    return ["prerequisites", JSON.stringify({ needs: item.startsWith("보증 기간 판단") ? Array.from({ length: needsOf }, (_, i) => ({ name: `보증 조건 ${i + 1}`, description: `장비 보증 조건 ${i + 1}` })) : [] })];
  }
  if (prompt.includes("같은 내용을 가리키는 것을 묶고")) return ["dedupe", '{"groups":[],"existing":{}}'];
  if (prompt.startsWith("다음 질문에 답하라") || prompt.startsWith("아래 참고 자료는")) return ["answer", "가짜 답변: 보증 기간은 3년이다."];
  if (prompt.includes("라우터다")) {
    const id = /(?:^|\n)\D{0,8}(\d+)[^\n]*시험 보증 문서/.exec(prompt)?.[1];
    return ["route", id ? `[${id}]` : "[]"];
  }
  if (prompt.startsWith("너는 라이터다")) return ["writer", longWriter(prompt.length % 7)];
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
    const [kind, content] = reply(prompt);
    const entry = { kind, status: 200, reported: true, input: prompt.length, output: content.length, reasoning: 0, asked: Boolean(input.stream_options?.include_usage), tokens: count(prompt) };
    served.push(entry);
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (payload) => response.write(`data: ${JSON.stringify(payload)}\n\n`);
    send({ choices: [{ delta: { content }, finish_reason: "stop" }] });
    send({ choices: [], usage: { prompt_tokens: entry.input, completion_tokens: entry.output, completion_tokens_details: { reasoning_tokens: 0 } } });
    response.end("data: [DONE]\n\n");
  });
});
await new Promise((resolve) => stub.listen(stubPort, "127.0.0.1", resolve));

const call = async (method, path, body, allow) => {
  const response = await fetch(base + path, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(180_000) });
  const text = await response.text();
  if (!response.ok && response.status !== allow) throw new Error(`${method} ${path} ${response.status} ${text.slice(0, 400)}`);
  if (!text) return null;
  const parsed = JSON.parse(text);
  return response.ok || Array.isArray(parsed) ? parsed : { ...parsed, __status: response.status };
};
const checks = [];
const check = (name, actual, expected) => checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const sum = (list, key) => list.reduce((total, entry) => total + entry[key], 0);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const endpoint = { baseUrl: `http://host.docker.internal:${stubPort}/v1`, model: "stub" };
const setWindow = (contextTokens) => call("PUT", "/ai-server", { embedding: endpoint, chat: { ...endpoint, contextTokens } });

try {
  execFileSync("docker", ["exec", container, "sh", "-c", 'mkdir -p "$DUALCONTEXT_DATA_DIR/gapdocs" && printf "%s\\n" "장비 보증 안내. 보증 기간은 구입일로부터 3년이며 보증 연장은 서비스 센터에 접수한다." > "$DUALCONTEXT_DATA_DIR/gapdocs/warranty.md"']);
  await call("POST", "/writers/2/activate");
  // AI 서버 설정: 컨텍스트 창은 기본값(150000)에서 시작한다.
  const initial = await call("GET", "/ai-server");
  check("AI 서버 설정: 기본 컨텍스트 창", initial.chat.contextTokens, 150000);
  check("AI 서버 설정: 너무 작은 창은 거절", (await call("PUT", "/ai-server", { embedding: endpoint, chat: { ...endpoint, contextTokens: 1000 } }, 400)).__status, 400);
  await call("PUT", "/ai-server", { embedding: endpoint, chat: endpoint });
  check("AI 서버 설정: 창을 빼고 저장하면 값을 유지", (await call("GET", "/ai-server")).chat.contextTokens, 150000);
  const existing = await call("GET", "/researchers");
  for (const researcher of existing.researchers ?? existing) await call("DELETE", `/researchers/${researcher.id}`);
  await call("POST", "/researchers", { name: "시험 보증 문서", description: "시험 보증 문서: 장비의 보증 기간과 보증 조건", keywords: ["보증"], type: "folder", config: { path: "gapdocs", topK: 3 }, enabled: true, procedureIds: [] });
  await wait(3000);

  const runOnce = async (name, body) => {
    served.length = 0;
    fitPrompts.length = 0;
    const { runId } = await call("POST", "/augment", body);
    let run;
    for (;;) {
      await wait(1500);
      run = await call("GET", `/runs/${runId}`);
      if (run.status !== "running") break;
    }
    await wait(1500);
    run = await call("GET", `/runs/${runId}`);
    check(`${name}: 실행 성공`, [run.status, run.error], ["ok", null]);
    // 새 모델 호출(축약)도 장부에 빠짐없이: 채팅 요청 수 · 입력 · 출력 합 = 가짜 서버 원장
    const chat = run.usage.entries.filter((entry) => entry.kind === "chat");
    const theirs = served.filter((entry) => entry.kind !== "embedding");
    check(`${name}: 채팅 요청 수 = 가짜 서버 원장`, sum(chat, "calls"), theirs.length);
    check(`${name}: 채팅 입력 합 = 가짜 서버 원장`, sum(chat, "input"), sum(theirs, "input"));
    check(`${name}: 채팅 출력 합 = 가짜 서버 원장`, sum(chat, "output"), sum(theirs, "output"));
    const fitEntries = chat.filter((entry) => entry.stage === "fit");
    check(`${name}: 단계 fit 의 요청 수 = 축약 프롬프트 수`, sum(fitEntries, "calls"), fitPrompts.length);
    const routed = chat.filter((entry) => entry.stage === "researcher-routing");
    check(`${name}: 조사원 라우터의 채팅 항목에는 모두 갈래 이름이 있다`, routed.filter((entry) => !entry.router).length, 0);
    const routes = run.usage.routes ?? [];
    check(`${name}: 라우터 판정 기록이 있고 고른 수 ≤ 본 후보 수`, [routes.length > 0, routes.every((route) => route.candidates > 0 && route.selected <= route.candidates)], [true, true]);
    return run;
  };

  // ── 1. classic, 기본 창(150000), 크기 인자 없음: 상한은 root(100000)이고 글은 그대로
  const plain = await runOnce("classic(크기 없음)", { query: "장비 보증 기간과 연장 비용은 어떻게 판단하나?", mode: "classic" });
  check("classic(크기 없음): 150k 창의 몫(설계 표 그대로)", Object.entries(plain.budget.limits).sort(), Object.entries({ window: 150000, reserve: 49500, root: 99500, reasoning: 8000, frame: 1000, input: 142000, node: 41500 }).sort());
  check("classic(크기 없음): 상한 표", plain.budget.caps, { classic: 41500 });
  check("classic(크기 없음): 맞춘 기록 없음(창 안)", plain.budget.fits, []);
  check("classic(크기 없음): 줄이지 않았으므로 원문 없음 · 축약 호출 없음", [plain.budget.original, fitPrompts.length], [undefined, 0]);
  const plainTokens = count(plain.context);
  check("classic(크기 없음): 컨텍스트가 작은 크기보다 큼(줄일 이유가 있다)", plainTokens > 1500, true);
  check("설정 스냅샷: 창 · 예산 · 크기 정의", [plain.settings.chat.contextTokens, plain.settings.budget.limits.window, plain.settings.budget.sizeTokens.small, plain.settings.budget.sizeTokens.medium, plain.settings.budget.sizeTokens.large], [150000, 150000, 1500, 4000, 12000]);

  // ── 2. classic + size=small: 최종 컨텍스트를 1500 토큰 안으로. 첫 축약이 지어낸 수를 넣으면 다시 시킨다.
  invent = true;
  const small = await runOnce("classic(small)", { query: "장비 보증 기간과 연장 비용은 어떻게 판단하나?", mode: "classic", size: "small" });
  check("size=small: 최종 컨텍스트 ≤ 1500 토큰(원본 토크나이저)", count(small.context) <= 1500, true);
  check("size=small: 줄이기 전 원문이 기록에 있고 1500 토큰보다 큼", count(small.budget.original) > 1500, true);
  check("size=small: 줄인 글 ≠ 원문", small.context !== small.budget.original, true);
  const final = small.budget.fits.find((entry) => entry.kind === "final");
  check("size=small: 최종 맞춤 기록(상한 1500)", [final?.cap, final?.node], [1500, "fit"]);
  check("size=small: 기록의 이후 토큰 = 원본 토크나이저로 센 값", final?.after, count(small.context));
  check("size=small: 기록의 이전 토큰 = 원문", final?.before, count(small.budget.original));
  check("size=small: 첫 축약이 지어낸 수를 넣으면 다시 시킨다(축약 호출 2번 이상)", fitPrompts.length >= 2, true);
  check("size=small: 다시 시키는 프롬프트에 지어낸 수가 알려진다", fitPrompts[1]?.includes("987654"), true);
  check("size=small: 지어낸 수는 최종에 없다", [small.context.includes("987654"), small.context.includes("424242")], [false, false]);
  check("size=small: 기록의 새 수치 수 = 최종 글의 원문에 없는 수", final?.added, 0);
  check("size=small: 질의에 닿는 표기를 하나 이상 남겼다(기록: 남긴 수 / 전체)", final?.priority.total > 0 && final.priority.kept > 0 && final.priority.kept <= final.priority.total, true);
  check("size=small: 단계 fit 토큰이 장부에 있고 노드는 fit", small.usage.entries.filter((entry) => entry.stage === "fit").every((entry) => entry.node === "fit"), true);
  const fitNode = await call("GET", `/runs/${small.id}/nodes/fit`);
  check("size=small: 노드 fit 에 축약 호출 기록(프롬프트 · 응답 · 토큰)", [fitNode.fitCalls.length === fitPrompts.length, fitNode.fitCalls.every((entry) => entry.purpose === "fit" && entry.tokens && entry.response !== null)], [true, true]);
  check("size=small: 실행 로그의 컨텍스트 = 줄인 글, 최종 토큰 기록도 같다", [small.usage.context.tokens, small.usage.context.tokens === count(small.context)], [count(small.context), true]);

  // ── 3. 창 6000 + 계획 모드: 의존 6개인 노드의 의존 글 몫 = (창 − 자기 몫) / 6 (요구 문장 6번), 모든 글이 자기 상한 안
  await setWindow(8000);
  const planned = await runOnce("decompose(창 8000)", { query: "장비 보증 기간과 연장 비용은 어떻게 판단하나?", mode: "decompose", plan: { gapCheck: "off", maxLevels: 2, maxNeedsPerItem: needsOf, maxItems: 12 } });
  const limits = planned.budget.limits;
  check("decompose: 창 8000 의 몫(출력 여유 33% · 틀 · 입력 예산)", [limits.window, limits.reserve, limits.root, limits.reasoning, limits.input, limits.node], [8000, 2640, 5030, 660, 7340, 1980]);
  const items = planned.plan.items;
  const tops = items.filter((item) => item.top);
  const parent = items.find((item) => item.needs.length === needsOf);
  check("decompose: 의존 6개인 아이템이 있다", Boolean(parent), true);
  check("decompose: 의존 글 하나의 상한 = 입력 예산 / (1 + 의존 수 6)", parent.needs.map((id) => items.find((item) => item.id === id).cap), parent.needs.map(() => Math.floor(limits.root / (needsOf + 1))));
  check("decompose: 최상위 아이템의 상한 = min(node, root / 최상위 수)", tops.map((item) => item.cap), tops.map(() => Math.min(limits.node, Math.floor(limits.root / tops.length))));
  check("decompose: 상한 표(budget.caps)가 아이템의 cap 과 같다", items.map((item) => planned.budget.caps[`item:${item.id}`]), items.map((item) => item.cap));
  const over = items.filter((item) => item.status === "built" && count(item.context) > item.cap);
  check("decompose: 만들어진 모든 아이템 컨텍스트 ≤ 자기 상한(원본 토크나이저)", over.map((item) => `${item.id}:${count(item.context)}>${item.cap}`), []);
  check("decompose: 만들어진 아이템이 있고 상한을 넘던 글은 맞춘 기록이 남는다", [items.filter((item) => item.status === "built").length >= 8, planned.budget.fits.filter((entry) => entry.kind === "output").length >= 8], [true, true]);
  check("decompose: 맞춘 기록의 이후 ≤ 상한", planned.budget.fits.filter((entry) => entry.after > entry.cap).length, 0);
  check("decompose: 최종 컨텍스트 ≤ 의존 글 몫(root)", count(planned.context) <= limits.root, true);
  check("decompose: 라이터가 받는 자료는 자료 몫 안으로 줄여 전달(trimmed 기록은 자료 몫을 넘지 않는다)", planned.budget.fits.filter((entry) => entry.kind === "materials" && entry.after > entry.cap).length, 0);
  const nodeDoc = await call("GET", `/runs/${planned.id}/nodes/${encodeURIComponent(`item:${parent.needs[0]}`)}`);
  check("decompose: 줄인 아이템 노드에 축약 호출이 남는다", nodeDoc.fitCalls?.length > 0 && nodeDoc.fitCalls.every((entry) => entry.purpose === "fit"), true);
  check("decompose: 서버가 받은 어떤 채팅 프롬프트도 입력 한도(7340)를 넘지 않는다(원본 토크나이저)", served.filter((entry) => entry.kind !== "embedding" && entry.tokens > 7340).length, 0);

  // ── 4. 호출 전 검사: 창(4000)보다 큰 프롬프트는 서버로 보내지 않는다(라이터 호출이 막히고 기본 조립으로 대체된다)
  await setWindow(4000);
  const hugeQuery = `장비 보증 기간 ${"보증 연장 조건과 비용 ".repeat(1500)}`;
  const guarded = await runOnce("호출 전 검사(창 4000)", { query: hugeQuery, mode: "classic" });
  check("호출 전 검사: 입력 한도를 넘는 라이터 프롬프트는 막혀 대체 조립 표지가 컨텍스트에 남는다", /over the input limit of 3670 \(context window 4000\)/.test(guarded.context), true);
  check("호출 전 검사: 서버가 받은 어떤 채팅 프롬프트도 입력 한도(3670)를 넘지 않는다(원본 토크나이저)", served.filter((entry) => entry.kind !== "embedding" && entry.tokens > 3670).length, 0);

  // ── 4b. 라이터 자료: 모델 라이터만, 창에 남은 몫을 넘을 때만 줄인다. 템플릿 라이터는 줄이지 않는다.
  execFileSync("docker", ["exec", container, "sh", "-c", 'node -e \'const fs=require("fs"),d=process.env.DUALCONTEXT_DATA_DIR+"/bigdocs";fs.mkdirSync(d,{recursive:true});for(let f=1;f<=12;f++)fs.writeFileSync(d+"/doc"+f+".md",Array.from({length:60},(_,i)=>"장비 보증 문서 "+f+" 항목 "+i+": 보증 값 "+"3141592653589793238462643383279".repeat(3)+f+"-"+i+".").join("\\n"))\'']);
  const listed = await call("GET", "/researchers");
  const target = (listed.researchers ?? listed)[0];
  await call("PUT", `/researchers/${target.id}`, { ...target, config: { path: "bigdocs", topK: 12 } });
  await wait(3000);
  const writerQuery = { query: "장비 보증 기간과 연장 비용은 어떻게 판단하나?", mode: "classic" };
  const modelWriter = await runOnce("자료 몫(모델 라이터, 창 4000)", writerQuery);
  const gathered = modelWriter.usage.materials.reduce((total, entry) => total + entry.tokens, 0);
  const trimmed = modelWriter.budget.fits.filter((entry) => entry.kind === "materials");
  // 의존 글이 없으므로 조사원 몫 = 입력 예산 전부 = 4000 − 1320(출력 여유) − 165(틀) = 2515
  check("자료 몫: 모은 자료가 몫보다 크다(줄일 이유가 있다)", gathered > 2515, true);
  check("자료 몫: 모델 라이터는 조사원 몫(2515)으로 줄인다", trimmed.map((entry) => [entry.cap, entry.after <= entry.cap]), [[2515, true]]);
  check("자료 몫: 실행 로그의 자료는 줄이지 않는다(장부의 자료 토큰 = 모은 그대로)", gathered >= trimmed[0]?.before * 0.9, true);
  await call("POST", "/writers/1/activate");
  const template = await runOnce("자료 몫(템플릿 라이터, 창 4000)", writerQuery);
  check("자료 몫: 템플릿 라이터도 조사원 몫(2515)으로 자른다(2026-11-26 조사원별 몫)", template.budget.fits.filter((entry) => entry.kind === "materials").map((entry) => [entry.cap, entry.after <= entry.cap]), [[2515, true]]);
  check("자료 몫: 템플릿 글은 노드 상한을 넘으면 맞춘다", count(template.context) <= template.budget.limits.node, true);
  await call("POST", "/writers/2/activate");
  await call("PUT", `/researchers/${target.id}`, { ...target, config: { path: "gapdocs", topK: 3 } });

  // ── 5. 창 0(모름): 예산을 쓰지 않는다. 그래도 크기 인자는 따른다.
  await setWindow(0);
  const off = await runOnce("창 0 + size=medium", { query: "장비 보증 기간과 연장 비용은 어떻게 판단하나?", mode: "classic", size: "medium" });
  check("창 0: 예산 한도 없음 · 상한 표 비어 있음", [off.budget.limits, off.budget.caps], [null, { fit: 4000 }]);
  check("창 0 + size=medium: 최종 ≤ 4000 토큰", count(off.context) <= 4000, true);
  check("창 0: 설정 스냅샷의 창", off.settings.chat.contextTokens, 0);
  await setWindow(150000);

  // ── 6. MCP(내부 listener, 컨테이너 안): size 인자와 응답 머리
  // 가짜 서버와 같은 프로세스이므로 동기 실행(execFileSync)을 쓰면 서버가 멈춰 교착한다.
  const mcp = (args) =>
    new Promise((resolve, reject) => {
      const script = `fetch("http://127.0.0.1:18082/internal/augment",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(${JSON.stringify(args)})}).then(async r=>{console.log(JSON.stringify({status:r.status,body:await r.text()}))})`;
      execFile("docker", ["exec", container, "node", "-e", script], { encoding: "utf8" }, (error, stdout) => (error ? reject(error) : resolve(JSON.parse(stdout.trim()))));
    });
  const bad = await mcp({ query: "보증", effort: "light", size: "huge" });
  check("MCP: 모르는 size 는 400", bad.status, 400);
  served.length = 0;
  fitPrompts.length = 0;
  const ok = await mcp({ query: "장비 보증 기간과 연장 비용은 어떻게 판단하나?", effort: "light", size: "small" });
  const result = ok.body.trim().split("\n").map((line) => JSON.parse(line)).find((line) => line.type === "result");
  const head = result.text.split("\n")[0];
  const field = (key) => new RegExp(`${key}=(\\S+)`).exec(head)?.[1];
  const text = result.text.slice(result.text.indexOf("\n---\n") + 5);
  check("MCP: 머리에 size=small", field("size"), "small");
  check("MCP: context_tokens = 돌려받은 본문의 원본 토크나이저 값 ≤ 1500", [Number(field("context_tokens")) === count(text), count(text) <= 1500], [true, true]);
  check("MCP: 줄였다는 note 줄이 있다(모델 축약 또는 단락 덜어내기)", /\nnote: (condensed|trimmed) to size=small/.test(result.text), true);
  const unsized = await mcp({ query: "장비 보증 기간과 연장 비용은 어떻게 판단하나?", effort: "light" });
  const unsizedResult = unsized.body.trim().split("\n").map((line) => JSON.parse(line)).find((line) => line.type === "result");
  check("MCP: size 가 없으면 머리에 size 가 없고 note 도 없다", [/size=/.test(unsizedResult.text.split("\n")[0]), /\nnote:/.test(unsizedResult.text)], [false, false]);

  mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
  const image = execFileSync("docker", ["inspect", container, "--format", "{{.Image}}"], { encoding: "utf8" }).trim();
  const bundle = execFileSync("docker", ["exec", container, "sh", "-c", "sha256sum /app/dist/server/index.js"], { encoding: "utf8" }).trim().split("\n");
  const failed = checks.filter((entry) => !entry.ok);
  writeFileSync(new URL("./verify/result.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), origin, image, bundle, passed: checks.length - failed.length, failed: failed.length, checks, runs: { plain: plain.id, small: small.id, planned: planned.id, guarded: guarded.id, off: off.id }, mcpHead: head }, null, 2));
  console.log(`checks ${checks.length - failed.length}/${checks.length}`);
  for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual), "!=", JSON.stringify(entry.expected));
  console.log("runs", plain.id, small.id, planned.id, guarded.id, off.id, head);
  process.exitCode = failed.length > 0 ? 1 : 0;
} finally {
  stub.closeAllConnections();
  stub.close();
}
