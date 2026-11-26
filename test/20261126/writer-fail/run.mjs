// 라이터 실패 표지 보존 검증(격리 시험 인스턴스 전용): 가짜 모델 서버가 라이터 요청을 거절해 템플릿 조립으로 대체되게 하고,
// 대체 글이 노드 상한을 넘어 크기 맞춤을 거쳐도 실패 표지가 컨텍스트에 남는지 실행 로그로 본다.
// 사용: node test/20261126/writer-fail/run.mjs http://127.0.0.1:18199 <표지>   (컨테이너 이름 dualcontext-budget-test)
// 결과: test/20261126/writer-fail/verify/<표지>.json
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

let refused = 0;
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
    if (prompt.startsWith("너는 라이터다")) {
      refused += 1;
      response.writeHead(400, { "content-type": "application/json" });
      return response.end(JSON.stringify({ error: { message: "stub refuses the writer" } }));
    }
    let content = "[]";
    if (prompt.startsWith("아래 자료를 질의에 답하는 데 필요한 내용을 중심으로 줄여라")) content = "요약";
    else if (prompt.startsWith("다음 질문에 답하라") || prompt.startsWith("아래 참고 자료는")) content = "가짜 답변";
    else if (prompt.includes("라우터다")) content = JSON.stringify([...prompt.matchAll(/(?:^|\n)\D{0,8}(\d+)[^\n]*시험 보증/g)].map((match) => Number(match[1])));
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
const mark = "[라이터 LLM 호출 실패";

try {
  execFileSync("docker", ["exec", container, "sh", "-c", 'node -e \'const fs=require("fs"),d=process.env.DUALCONTEXT_DATA_DIR+"/bigdocs";fs.mkdirSync(d,{recursive:true});for(let f=1;f<=12;f++)fs.writeFileSync(d+"/doc"+f+".md",Array.from({length:60},(_,i)=>"장비 보증 문서 "+f+" 항목 "+i+": 보증 값 "+"3141592653589793238462643383279".repeat(3)+f+"-"+i+".").join("\\n"))\'']);
  const endpoint = { baseUrl: `http://host.docker.internal:${stubPort}/v1`, model: "stub" };
  await call("PUT", "/ai-server", { embedding: endpoint, chat: { ...endpoint, contextTokens: 4000 } });
  await call("POST", "/writers/2/activate");
  const existing = await call("GET", "/researchers");
  for (const researcher of existing.researchers ?? existing) await call("DELETE", `/researchers/${researcher.id}`);
  await call("POST", "/researchers", { name: "시험 보증 문서", description: "시험 보증 문서: 장비의 보증 기간과 보증 조건", keywords: ["보증"], type: "folder", config: { path: "bigdocs", topK: 12 }, enabled: true, procedureIds: [] });
  await wait(3000);

  for (const [name, extra, capNode] of [["기본(크기 없음)", {}, null], ["기본(size=small)", { size: "small" }, "fit"]]) {
    refused = 0;
    const { runId } = await call("POST", "/augment", { query: "장비 보증 기간과 연장 비용은 어떻게 판단하나?", mode: "classic", ...extra });
    let run;
    do {
      await wait(1500);
      run = await call("GET", `/runs/${runId}`);
    } while (run.status === "running");
    check(`${name}: 실행 성공`, [run.status, run.error], ["ok", null]);
    check(`${name}: 서버가 라이터 요청을 거절했다`, refused > 0, true);
    const output = run.budget.fits.find((entry) => entry.kind === "output");
    check(`${name}: 대체 글이 노드 상한을 넘어 맞춤을 거쳤다`, Boolean(output) && output.before > output.cap, true);
    check(`${name}: 컨텍스트에 실패 표지가 한 번 있다`, run.context.split(mark).length - 1, 1);
    check(`${name}: 표지에 거절 이유가 있다`, run.context.includes("stub refuses the writer") || run.context.includes("400"), true);
    const cap = capNode ? 1500 : run.budget.limits.root;
    check(`${name}: 컨텍스트 ≤ 상한 ${cap}(원본 토크나이저)`, count(run.context) <= cap, true);
  }

  mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
  const image = execFileSync("docker", ["inspect", container, "--format", "{{.Image}}"], { encoding: "utf8" }).trim();
  const bundle = execFileSync("docker", ["exec", container, "sh", "-c", "sha256sum /app/dist/server/index.js"], { encoding: "utf8" }).trim();
  const failed = checks.filter((entry) => !entry.ok);
  writeFileSync(new URL(`./verify/${label}.json`, import.meta.url), JSON.stringify({ at: new Date().toISOString(), origin, image, bundle, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
  console.log(`${label}: checks ${checks.length - failed.length}/${checks.length}`);
  for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual), "!=", JSON.stringify(entry.expected));
  process.exitCode = failed.length > 0 ? 1 : 0;
} finally {
  stub.closeAllConnections();
  stub.close();
}
