// LLM 라이터의 자료 중복 삽입 검증(격리 시험 인스턴스 전용): 조사원 하나에 분석 관점 둘을 붙이고, 자료가 창의 몫을 넘게 한 뒤
// 가짜 모델 서버가 **실제로 받은** 라이터 프롬프트를 원장으로 삼아 요구를 본다: 자료는 한 번만, 프롬프트는 입력 한도 안, 대체 조립 없음.
// 사용: node test/20261126/writer-dup/run.mjs http://127.0.0.1:18199 <표지>   (컨테이너 이름 dualcontext-budget-test)
// 결과: test/20261126/writer-dup/verify/<표지>.json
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
const window = 4000;
const inputLimit = 3670; // 창 4000 − 추론 몫 330 (docs/context-budget.md 의 몫 표)

const require = createRequire(new URL("../../../packages/tokenizer/package.json", import.meta.url));
const { Tokenizer } = require("@huggingface/tokenizers");
const snapshots = `${homedir()}/.cache/huggingface/hub/models--Qwen--Qwen3.5-0.8B/snapshots`;
const oracle = new Tokenizer(JSON.parse(readFileSync(`${snapshots}/${readdirSync(snapshots)[0]}/tokenizer.json`, "utf8")), {});
const count = (text) => (text === "" ? 0 : oracle.encode(text, { add_special_tokens: false }).ids.length);

const writerAnswer = "모델 라이터가 쓴 글이다. 보증 기간은 3년이다.";
const writerPrompts = [];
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
    const prompt = input.messages?.[0]?.content ?? "";
    let content = "[]";
    if (prompt.startsWith("너는 라이터다")) {
      writerPrompts.push(prompt);
      content = writerAnswer;
    } else if (prompt.startsWith("다음 질문에 답하라") || prompt.startsWith("아래 참고 자료는")) content = "가짜 답변";
    else if (prompt.includes("라우터다")) {
      const ids = [...prompt.matchAll(/(?:^|\n)\D{0,8}(\d+)[^\n]*시험 보증/g)].map((match) => Number(match[1]));
      content = JSON.stringify(ids);
    }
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
  await call("PUT", "/ai-server", { embedding: endpoint, chat: { ...endpoint, contextTokens: window } });
  await call("POST", "/writers/2/activate");
  // 기본 설정은 프로시저를 하나만 고른다. 관점이 둘인 조건을 만들려고 격리 인스턴스의 선택 수를 2로 한다.
  const routerConfig = await call("GET", "/router");
  await call("PUT", "/router", { ...routerConfig, procedure: { steps: routerConfig.procedure.steps.map((step) => ({ ...step, topK: 2 })) } });
  const existing = await call("GET", "/researchers");
  for (const researcher of existing.researchers ?? existing) await call("DELETE", `/researchers/${researcher.id}`);
  const procedureIds = [];
  for (const name of ["시험 보증 관점 가", "시험 보증 관점 나"]) {
    const made = await call("POST", "/procedures", { name: `${name} ${label}`, steps: ["보증 조건을 본다"], impacts: ["보증 기간"], outputFormat: "목록" });
    procedureIds.push((made.procedure ?? made).id);
  }
  await call("POST", "/researchers", { name: "시험 보증 문서", description: "시험 보증 문서: 장비의 보증 기간과 보증 조건", keywords: ["보증"], type: "folder", config: { path: "bigdocs", topK: 12 }, enabled: true, procedureIds });
  await wait(3000);

  const { runId } = await call("POST", "/augment", { query: "장비 보증 기간과 연장 비용은 어떻게 판단하나?", mode: "classic" });
  let run;
  do {
    await wait(1500);
    run = await call("GET", `/runs/${runId}`);
  } while (run.status === "running");

  check("실행 성공", [run.status, run.error], ["ok", null]);
  check("조사원 하나에 분석 관점 둘(쌍 2개, 같은 조사원)", [run.pairs.length, new Set(run.pairs.map((pair) => pair.researcher)).size, new Set(run.pairs.map((pair) => pair.procedure)).size], [2, 1, 2]);
  const gathered = run.usage.materials.reduce((sum, entry) => sum + entry.tokens, 0);
  check("모은 자료가 조사원 몫(2515)보다 크다", gathered > 2515, true);
  check("서버가 라이터 프롬프트를 받았다(1번)", writerPrompts.length, 1);
  const prompt = writerPrompts[0] ?? "";
  const lines = prompt.split("\n").filter((line) => line.startsWith("- [출처: "));
  check("받은 프롬프트에 자료가 있고 되풀이된 자료 줄이 없다", [lines.length > 0, lines.length - new Set(lines).size], [true, 0]);
  check("받은 프롬프트에 두 관점이 모두 있다", ["시험 보증 관점 가", "시험 보증 관점 나"].map((name) => prompt.includes(name)), [true, true]);
  check("받은 프롬프트 ≤ 입력 한도(원본 토크나이저)", prompt !== "" && count(prompt) <= inputLimit, true);
  check("컨텍스트는 모델 라이터의 글이고 대체 조립이 아니다", [run.context.includes(writerAnswer), run.context.includes("라이터 LLM 호출 실패")], [true, false]);

  mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
  const image = execFileSync("docker", ["inspect", container, "--format", "{{.Image}}"], { encoding: "utf8" }).trim();
  const bundle = execFileSync("docker", ["exec", container, "sh", "-c", "sha256sum /app/dist/server/index.js"], { encoding: "utf8" }).trim();
  const failed = checks.filter((entry) => !entry.ok);
  writeFileSync(new URL(`./verify/${label}.json`, import.meta.url), JSON.stringify({ at: new Date().toISOString(), origin, image, bundle, window, promptTokens: count(prompt), gathered, contextHead: run.context.slice(0, 200), passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
  console.log(`${label}: checks ${checks.length - failed.length}/${checks.length} promptTokens=${count(prompt)} gathered=${gathered}`);
  for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual), "!=", JSON.stringify(entry.expected));
  console.log("head", run.context.split("\n")[0]);
  process.exitCode = failed.length > 0 ? 1 : 0;
} finally {
  stub.closeAllConnections();
  stub.close();
}
