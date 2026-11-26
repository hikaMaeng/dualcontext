// 노드 예산 명세 검증(격리 시험 인스턴스 전용). 요구(사용자 명세):
//  1·2. 최종 출력 크기를 1차 아이템이 나눠 갖는다.
//  3. 라이터 창 = 틀 + 출력 여유(33%) + 조사원 결과(x) + 의존 글(y1…), x : y1 : y2 = 1 : 1 : 1. 라이터 프롬프트에 출력 제한을 알리고 정적으로 세어 지킨다.
//  4. 관계는 전파되지 않는다: 2차의 출력 제한은 부모의 몫이고, 2차의 입력 제약은 자기 의존에만 따른다.
// 가짜 모델 서버가 **받은** 라이터 프롬프트와 원본 토크나이저를 기준으로 본다.
// 사용: node test/20261126/node-budget/run.mjs http://127.0.0.1:18199 <표지>   (컨테이너 이름 dualcontext-budget-test)
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";

const [origin, label = "result"] = process.argv.slice(2);
if (!origin || origin.includes(":18081")) throw new Error("격리 인스턴스 주소가 필요하다(실사용 배포에는 실행하지 않는다)");
const container = "dualcontext-budget-test";
const stubPort = 18198;
const base = `${origin}/api/admin`;

const require = createRequire(new URL("../../../packages/tokenizer/package.json", import.meta.url));
const { Tokenizer } = require("@huggingface/tokenizers");
const snapshots = `${homedir()}/.cache/huggingface/hub/models--Qwen--Qwen3.5-0.8B/snapshots`;
const oracle = new Tokenizer(JSON.parse(readFileSync(`${snapshots}/${readdirSync(snapshots)[0]}/tokenizer.json`, "utf8")), {});
const count = (text) => (text === "" ? 0 : oracle.encode(text, { add_special_tokens: false }).ids.length);

const longWriter = Array.from({ length: 400 }, (_, i) => `[R9-${i + 1}] 장비 보증 항목 ${i + 1}: 보증 값은 ${1000 + i} 이고 코드 WARR_${i} 로 접수한다. 보증 연장 ${i * 3 + 10} 개월.`).join("\n\n");
const between = (text, name) => new RegExp(`<<<${name}\\n([\\s\\S]*?)\\n${name}>>>`).exec(text)?.[1] ?? "";
let tops = [];
const writerPrompts = [];
function reply(prompt) {
  if (prompt.startsWith("아래 자료를 질의에 답하는 데 필요한 내용을 중심으로 줄여라")) {
    const limit = Number(/결과는 (\d+)자 이내/.exec(prompt)?.[1] ?? 500);
    let out = "";
    for (const line of between(prompt, "자료").split("\n")) {
      if ((out + line).length > limit) break;
      out += `${line}\n`;
    }
    return out.trim() || "요약";
  }
  if (prompt.includes("핵심 컨텍스트(배경 지식 · 자료 묶음)")) return JSON.stringify({ items: tops.map((name) => ({ name, description: `장비 보증 ${name}` })) });
  if (prompt.includes("사전 컨텍스트를 찾는다")) {
    const item = between(prompt, "ITEM");
    const top = tops.find((name) => item.startsWith(`${name}:`));
    return JSON.stringify({ needs: top ? [1, 2].map((i) => ({ name: `${top} 조건 ${i}`, description: `장비 보증 ${top} 조건 ${i}` })) : [] });
  }
  if (prompt.includes("같은 내용을 가리키는 것을 묶고")) return '{"groups":[],"existing":{}}';
  if (prompt.includes("라우터다")) return JSON.stringify([...prompt.matchAll(/(?:^|\n)\D{0,8}(\d+)[^\n]*시험 보증/g)].map((match) => Number(match[1])));
  if (prompt.startsWith("너는 라이터다")) {
    writerPrompts.push(prompt);
    return longWriter;
  }
  return "[]";
}
const stub = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    const input = body ? JSON.parse(body) : {};
    if (request.url.endsWith("/embeddings")) {
      const data = [input.input].flat().map((_text, index) => ({ index, embedding: Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0)) }));
      response.writeHead(200, { "content-type": "application/json" });
      return response.end(JSON.stringify({ data }));
    }
    const content = reply(input.messages?.[0]?.content ?? "");
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\n`);
    response.end("data: [DONE]\n\n");
  });
});
await new Promise((resolve) => stub.listen(stubPort, "127.0.0.1", resolve));

const call = async (method, path, body) => {
  const response = await fetch(base + path, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(180_000) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} ${response.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};
const checks = [];
const check = (name, actual, expected) => checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  execFileSync("docker", ["exec", container, "sh", "-c", 'node -e \'const fs=require("fs"),d=process.env.DUALCONTEXT_DATA_DIR+"/bigdocs";fs.mkdirSync(d,{recursive:true});for(let f=1;f<=12;f++)fs.writeFileSync(d+"/doc"+f+".md",Array.from({length:60},(_,i)=>"장비 보증 문서 "+f+" 항목 "+i+": 보증 값 "+"3141592653589793238462643383279".repeat(3)+f+"-"+i+".").join("\\n"))\'']);
  const endpoint = { baseUrl: `http://host.docker.internal:${stubPort}/v1`, model: "stub" };
  await call("POST", "/writers/2/activate");
  const existing = await call("GET", "/researchers");
  for (const researcher of existing.researchers ?? existing) await call("DELETE", `/researchers/${researcher.id}`);
  await call("POST", "/researchers", { name: "시험 보증 문서", description: "시험 보증 문서: 장비의 보증 기간과 보증 조건", keywords: ["보증"], type: "folder", config: { path: "bigdocs", topK: 12 }, enabled: true, procedureIds: [] });
  await wait(3000);

  const summary = {};
  // 창, 1차 수, 크기, 틀+입력 예산(창 − 출력 여유 33%), 입력 예산
  for (const scenario of [
    { name: "창 150000 · 1차 4개 · large", window: 150000, tops: 4, size: "large", total: 12000, frame: 1000, reserve: 49500, root: 99500, node: 41500 },
    { name: "창 8000 · 1차 1개 · 크기 없음", window: 8000, tops: 1, size: null, total: null, frame: 330, reserve: 2640, root: 5030, node: 1980 }
  ]) {
    const { name } = scenario;
    await call("PUT", "/ai-server", { embedding: endpoint, chat: { ...endpoint, contextTokens: scenario.window } });
    tops = ["기간", "비용", "절차", "예외"].slice(0, scenario.tops);
    writerPrompts.length = 0;
    const { runId } = await call("POST", "/augment", { query: "장비 보증 기간과 비용은?", mode: "decompose", plan: { gapCheck: "off", maxLevels: 2, maxNeedsPerItem: 2, maxItems: 16 }, ...(scenario.size ? { size: scenario.size } : {}) });
    let run;
    do {
      await wait(1500);
      run = await call("GET", `/runs/${runId}`);
    } while (run.status === "running");
    const items = run.plan.items;
    const first = items.filter((item) => item.top);
    const second = items.filter((item) => !item.top);
    const share = (dependencies) => Math.floor(scenario.root / (1 + dependencies));
    check(`${name}: 실행 성공, 1차 ${scenario.tops}개와 2차 ${scenario.tops * 2}개`, [run.status, first.length, second.length], ["ok", scenario.tops, scenario.tops * 2]);
    check(`${name}: 창 = 틀 + 출력 여유 + 입력 예산`, [run.budget.limits.frame, run.budget.limits.reserve, run.budget.limits.root, run.budget.limits.node], [scenario.frame, scenario.reserve, scenario.root, scenario.node]);
    const topCap = Math.min(scenario.node, scenario.total ? Math.floor(scenario.total / scenario.tops) - 50 : Math.floor(scenario.root / scenario.tops));
    check(`${name}: 1차 상한`, first.map((item) => item.cap), first.map(() => topCap));
    check(`${name}: 2차 상한 = 부모의 몫(입력 예산 / 3). 1차의 상한은 전파되지 않는다`, second.map((item) => item.cap), second.map(() => Math.min(scenario.node, share(2))));
    check(`${name}: 모든 글 ≤ 자기 상한(원본 토크나이저)`, items.filter((item) => item.context.trim() === "" || count(item.context) > item.cap).map((item) => item.id), []);
    const materials = run.budget.fits.filter((fit) => fit.kind === "materials");
    const wrong = materials.filter((fit) => fit.cap !== share(items.find((item) => `item:${item.id}` === fit.node).needs.length) || fit.after > fit.cap);
    check(`${name}: 조사원 결과를 줄인 몫 = 입력 예산 / (1 + 의존 수)`, wrong.map((fit) => [fit.node, fit.cap, fit.after]), []);
    const limits = writerPrompts.map((prompt) => Number(/\[출력 제한\] 답은 (\d+)토큰/.exec(prompt)?.[1] ?? 0)).sort((a, b) => a - b);
    check(`${name}: 라이터 프롬프트마다 그 노드의 출력 상한을 알린다`, limits, items.map((item) => item.cap).sort((a, b) => a - b));
    check(`${name}: 받은 라이터 프롬프트 ≤ 창 − 출력 여유(원본 토크나이저)`, writerPrompts.filter((prompt) => count(prompt) > scenario.window - scenario.reserve).map((prompt) => count(prompt)), []);
    summary[name] = { id: runId, topCaps: first.map((item) => item.cap), secondCaps: second.map((item) => item.cap), contextTokens: count(run.context), materials: materials.map((fit) => [fit.node, fit.cap, fit.before, fit.after]), writerPromptTokens: writerPrompts.map(count), methods: run.budget.fits.map((fit) => `${fit.kind}:${fit.method}`) };
  }
  check("창 8000: 조사원 결과가 실제로 몫에 맞춰 줄었다(줄일 만큼 큰 자료였다)", summary["창 8000 · 1차 1개 · 크기 없음"].materials.length, 3);

  mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
  const image = execFileSync("docker", ["inspect", container, "--format", "{{.Image}}"], { encoding: "utf8" }).trim();
  const bundle = execFileSync("docker", ["exec", container, "sh", "-c", "sha256sum /app/dist/server/index.js"], { encoding: "utf8" }).trim();
  const failed = checks.filter((entry) => !entry.ok);
  writeFileSync(new URL(`./verify/${label}.json`, import.meta.url), JSON.stringify({ at: new Date().toISOString(), origin, image, bundle, summary, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
  console.log(`${label}: checks ${checks.length - failed.length}/${checks.length}`);
  for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual).slice(0, 200), "!=", JSON.stringify(entry.expected).slice(0, 200));
  console.log(JSON.stringify(summary));
  process.exitCode = failed.length > 0 ? 1 : 0;
} finally {
  stub.closeAllConnections();
  stub.close();
}
