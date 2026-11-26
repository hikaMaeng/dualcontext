// 조사원별 몫 검증(격리 시험 인스턴스 전용). 요구(사용자): 라우터가 선정한 조사원이 N 개면 개별 조사원의 출력은 조사원용 예산의 1/N 을 나눠 갖고,
// 라이터는 프롬프트를 구성할 때 개별 예산을 넘는 조사원을 잘라 취합한다.
// 조사원 하나만 큰 자료를 갖게 하고, 가짜 모델 서버가 **받은** 라이터 프롬프트(모델 라이터)와 만들어진 글(템플릿)을 원본 토크나이저로 센다.
// 사용: node test/20261126/researcher-share/run.mjs http://127.0.0.1:18199 <표지>   (컨테이너 이름 dualcontext-budget-test)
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
const root = 5030; // 창 8000 의 입력 예산(docs/context-budget.md 의 몫 표)

const require = createRequire(new URL("../../../packages/tokenizer/package.json", import.meta.url));
const { Tokenizer } = require("@huggingface/tokenizers");
const snapshots = `${homedir()}/.cache/huggingface/hub/models--Qwen--Qwen3.5-0.8B/snapshots`;
const oracle = new Tokenizer(JSON.parse(readFileSync(`${snapshots}/${readdirSync(snapshots)[0]}/tokenizer.json`, "utf8")), {});
const count = (text) => (text === "" ? 0 : oracle.encode(text, { add_special_tokens: false }).ids.length);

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
      content = "모델 라이터가 쓴 글이다.";
    } else if (prompt.includes("라우터다")) content = JSON.stringify([...prompt.matchAll(/(?:^|\n)\D{0,8}(\d+)[^\n]*시험 보증/g)].map((match) => Number(match[1])));
    else if (prompt.startsWith("다음 질문에 답하라") || prompt.startsWith("아래 참고 자료는")) content = "가짜 답변";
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
/** 모델 라이터 프롬프트에서 조사원마다 실린 자료(제목 + 본문)를 되살린다. */
const sectionsOf = (prompt) =>
  [...prompt.split("\n\n[출력 제한]")[0].matchAll(/조사원: ([^(\n]+?) \([\s\S]*?\n자료:\n([\s\S]*?)(?=\n\n### 쌍 |$)/g)].map(([, name, block]) => ({ name, tokens: block.split(/(?:^|\n)- \[출처: /).filter(Boolean).reduce((sum, item) => sum + count(item.replace("] ", "\n").trimEnd()), 0), text: block }));

try {
  execFileSync("docker", ["exec", container, "sh", "-c", 'node -e \'const fs=require("fs"),r=process.env.DUALCONTEXT_DATA_DIR;const w=(d,n,lines)=>{fs.mkdirSync(r+"/"+d,{recursive:true});for(let f=1;f<=n;f++)fs.writeFileSync(r+"/"+d+"/doc"+f+".md",Array.from({length:lines},(_,i)=>"장비 보증 문서 "+d+f+" 항목 "+i+": 보증 값 "+"3141592653589793238462643383279".repeat(3)+f+"-"+i+".").join("\\n"))};w("big",12,60);for(const d of ["s1","s2","s3","s4"])w(d,1,2)\'']);
  const endpoint = { baseUrl: `http://host.docker.internal:${stubPort}/v1`, model: "stub" };
  await call("PUT", "/ai-server", { embedding: endpoint, chat: { ...endpoint, contextTokens: 8000 } });
  const existing = await call("GET", "/researchers");
  for (const researcher of existing.researchers ?? existing) await call("DELETE", `/researchers/${researcher.id}`);
  for (const path of ["big", "s1", "s2", "s3", "s4"]) await call("POST", "/researchers", { name: `시험 보증 문서 ${path}`, description: `시험 보증 문서 ${path}: 장비의 보증 기간과 보증 조건`, keywords: ["보증"], type: "folder", config: { path, topK: 12 }, enabled: true, procedureIds: [] });
  await wait(4000);

  const summary = {};
  for (const [name, writerId] of [["모델 라이터(일괄)", 2], ["모델 라이터(쌍별)", 3], ["템플릿 라이터", 1]]) {
    await call("POST", `/writers/${writerId}/activate`);
    writerPrompts.length = 0;
    const { runId } = await call("POST", "/augment", { query: "장비 보증 기간과 연장 비용은 어떻게 판단하나?", mode: "classic" });
    let run;
    do {
      await wait(1500);
      run = await call("GET", `/runs/${runId}`);
    } while (run.status === "running");
    const researchers = [...new Set(run.pairs.map((pair) => pair.researcher))];
    const share = Math.floor(root / researchers.length);
    const cuts = run.budget.fits.filter((fit) => fit.kind === "materials");
    const big = "시험 보증 문서 big";
    check(`${name}: 실행 성공, 조사원 둘 이상`, [run.status, researchers.length >= 2, researchers.includes(big)], ["ok", true, true]);
    check(`${name}: 몫을 넘은 조사원만 자르고, 몫 = ${root} / 조사원 수`, cuts.map((fit) => [fit.researcher, fit.cap, fit.after <= fit.cap, fit.before > fit.cap]), [[big, share, true, true]]);
    check(`${name}: 실행 로그의 자료는 자르지 않는다`, run.pairs.some((pair) => pair.materials.some((material) => /…\(이하 \d+자 생략\)$/.test(material.text))), false);
    if (writerId !== 1) {
      const sections = writerPrompts.flatMap(sectionsOf);
      check(`${name}: 받은 프롬프트의 모든 조사원 자료 ≤ 몫(원본 토크나이저, 되살린 자료 ${sections.length}개)`, [sections.length >= researchers.length, sections.filter((section) => section.tokens > share).map((section) => [section.name, section.tokens])], [true, []]);
      check(`${name}: 큰 조사원의 자료는 잘린 표지가 있고 비지 않았다`, sections.filter((section) => section.name === big).map((section) => [/…\(이하 \d+자 생략\)/.test(section.text), section.tokens > share / 2]), [[true, true]]);
    } else {
      check(`${name}: 만들어진 글에 잘린 표지가 있다`, /…\(이하 \d+자 생략\)/.test(run.context), true);
    }
    summary[name] = { id: runId, researchers: researchers.length, share, cuts: cuts.map((fit) => [fit.researcher, fit.before, fit.after]), sections: writerPrompts.flatMap(sectionsOf).map((section) => [section.name, section.tokens]), contextTokens: count(run.context) };
  }
  await call("POST", "/writers/1/activate");

  mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
  const image = execFileSync("docker", ["inspect", container, "--format", "{{.Image}}"], { encoding: "utf8" }).trim();
  const bundle = execFileSync("docker", ["exec", container, "sh", "-c", "sha256sum /app/dist/server/index.js"], { encoding: "utf8" }).trim();
  const failed = checks.filter((entry) => !entry.ok);
  writeFileSync(new URL(`./verify/${label}.json`, import.meta.url), JSON.stringify({ at: new Date().toISOString(), origin, image, bundle, summary, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
  console.log(`${label}: checks ${checks.length - failed.length}/${checks.length}`);
  for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual).slice(0, 220), "!=", JSON.stringify(entry.expected).slice(0, 160));
  console.log(JSON.stringify(summary));
  process.exitCode = failed.length > 0 ? 1 : 0;
} finally {
  stub.closeAllConnections();
  stub.close();
}
