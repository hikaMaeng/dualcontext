// 크기 인자의 질의 분해 배분 검증(격리 시험 인스턴스 전용): 1차 3개(첫째는 2차 2개에 의존)로 분해하는 가짜 모델에 긴 글을 쓰게 하고,
// 요구 문장(「12000 출력 기준 질의분해가 3개라면 각 서브 질의 컨텍스트 생성은 4000 제한을 나눠 가져야 한다」)을 실행 로그와 원본 토크나이저로 본다.
// 사용: node test/20261126/size-split/run.mjs http://127.0.0.1:18199 <표지>   (컨테이너 이름 dualcontext-budget-test)
// 결과: test/20261126/size-split/verify/<표지>.json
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

// 라이터 글은 1차 몫(가장 큰 4000)보다 훨씬 길게 쓴다.
const longWriter = Array.from({ length: 300 }, (_, i) => `[R9-${i + 1}] 장비 보증 항목 ${i + 1}: 보증 값은 ${1000 + i} 이고 코드 WARR_${i} 로 접수한다. 보증 연장 ${i * 3 + 10} 개월.`).join("\n\n");
const between = (text, name) => new RegExp(`<<<${name}\\n([\\s\\S]*?)\\n${name}>>>`).exec(text)?.[1] ?? "";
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
  if (prompt.includes("핵심 컨텍스트(배경 지식 · 자료 묶음)")) return JSON.stringify({ items: ["기간", "비용", "절차"].map((name) => ({ name: `보증 ${name} 판단`, description: `장비 보증 ${name} 판단` })) });
  if (prompt.includes("사전 컨텍스트를 찾는다")) return JSON.stringify({ needs: between(prompt, "ITEM").startsWith("보증 기간 판단") ? [1, 2].map((i) => ({ name: `보증 조건 ${i}`, description: `장비 보증 조건 ${i}` })) : [] });
  if (prompt.includes("같은 내용을 가리키는 것을 묶고")) return '{"groups":[],"existing":{}}';
  if (prompt.includes("라우터다")) return JSON.stringify([...prompt.matchAll(/(?:^|\n)\D{0,8}(\d+)[^\n]*시험 보증/g)].map((match) => Number(match[1])));
  if (prompt.startsWith("너는 라이터다")) return longWriter;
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
  execFileSync("docker", ["exec", container, "sh", "-c", 'mkdir -p "$DUALCONTEXT_DATA_DIR/gapdocs" && printf "%s\\n" "장비 보증 안내. 보증 기간은 구입일로부터 3년이며 보증 연장은 서비스 센터에 접수한다." > "$DUALCONTEXT_DATA_DIR/gapdocs/warranty.md"']);
  const endpoint = { baseUrl: `http://host.docker.internal:${stubPort}/v1`, model: "stub" };
  await call("PUT", "/ai-server", { embedding: endpoint, chat: { ...endpoint, contextTokens: 150000 } });
  await call("POST", "/writers/2/activate");
  const existing = await call("GET", "/researchers");
  for (const researcher of existing.researchers ?? existing) await call("DELETE", `/researchers/${researcher.id}`);
  await call("POST", "/researchers", { name: "시험 보증 문서", description: "시험 보증 문서: 장비의 보증 기간과 보증 조건", keywords: ["보증"], type: "folder", config: { path: "gapdocs", topK: 3 }, enabled: true, procedureIds: [] });
  await wait(3000);

  const runs = {};
  const summary = {};
  for (const size of [null, "large", "medium", "small"]) {
    const name = size ?? "크기 없음";
    const { runId } = await call("POST", "/augment", { query: "장비 보증 기간과 비용, 절차는?", mode: "decompose", plan: { gapCheck: "off", maxLevels: 2, maxNeedsPerItem: 2, maxItems: 8 }, ...(size ? { size } : {}) });
    let run;
    do {
      await wait(1500);
      run = await call("GET", `/runs/${runId}`);
    } while (run.status === "running");
    runs[name] = run;
    const items = run.plan.items;
    const tops = items.filter((item) => item.top);
    const children = items.filter((item) => !item.top);
    summary[name] = { id: runId, topCaps: tops.map((item) => item.cap), topTokens: tops.map((item) => count(item.context)), childCaps: children.map((item) => item.cap), childTokens: children.map((item) => count(item.context)), contextTokens: count(run.context), fits: run.budget.fits.map((fit) => [fit.node, fit.kind, fit.method]) };
    check(`${name}: 실행 성공, 1차 3개와 2차 2개`, [run.status, tops.length, children.length], ["ok", 3, 2]);
    if (!size) continue;
    const total = { small: 1500, medium: 4000, large: 12000 }[size];
    const cap = Math.floor(total / 3) - 50;
    check(`${name}: 1차 상한 = ${total} / 3 - 50`, tops.map((item) => item.cap), [cap, cap, cap]);
    check(`${name}: 1차 글 ≤ 자기 상한(원본 토크나이저)`, tops.every((item) => item.context.trim() !== "" && count(item.context) <= cap), true);
    check(`${name}: 2차 상한은 크기 인자가 없을 때와 같다`, children.map((item) => item.cap), runs["크기 없음"].plan.items.filter((item) => !item.top).map((item) => item.cap));
    check(`${name}: 이어 붙인 최종 컨텍스트 ≤ ${total}`, count(run.context) <= total, true);
    const final = run.budget.fits.find((fit) => fit.kind === "final");
    check(`${name}: 최종 맞춤은 손대지 않는다(만들 때 나눴다)`, [final?.method, run.budget.original], ["as-is", undefined]);
    check(`${name}: 1차 아이템마다 크기를 지킨 맞춤 기록`, tops.every((item) => run.budget.fits.some((fit) => fit.kind === "output" && fit.node === `item:${item.id}`)), true);
  }

  mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
  const image = execFileSync("docker", ["inspect", container, "--format", "{{.Image}}"], { encoding: "utf8" }).trim();
  const bundle = execFileSync("docker", ["exec", container, "sh", "-c", "sha256sum /app/dist/server/index.js"], { encoding: "utf8" }).trim();
  const failed = checks.filter((entry) => !entry.ok);
  writeFileSync(new URL(`./verify/${label}.json`, import.meta.url), JSON.stringify({ at: new Date().toISOString(), origin, image, bundle, summary, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
  console.log(`${label}: checks ${checks.length - failed.length}/${checks.length}`);
  for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual), "!=", JSON.stringify(entry.expected));
  console.log(JSON.stringify(summary));
  process.exitCode = failed.length > 0 ? 1 : 0;
} finally {
  stub.closeAllConnections();
  stub.close();
}
