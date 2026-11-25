// OpenAI 호환 **가짜** 모델 서버(격리 시험 인스턴스 전용). 모델 품질이 아니라 빈틈 조사 절차의 배선을 확인한다.
// 사용: node test/20261125/gap-stub.mjs [포트=18198]. 받은 요청의 종류를 표준 출력에 한 줄씩 남긴다.
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 18198);
const between = (text, name) => new RegExp(`<<<${name}\\n([\\s\\S]*?)\\n${name}>>>`).exec(text)?.[1] ?? "";
// 폴더 조사원 발췌는 형태소 사이가 벌어진다(「3 년」). 태그를 뺀 글자 그대로 인용한다.
const quote = "보증 기간은 구입일로부터 3 년이며";

function reply(prompt) {
  if (prompt.includes("핵심 컨텍스트(배경 지식 · 자료 묶음)")) return ["analyze", JSON.stringify({ items: [{ name: "보증 기간 판단", description: "장비 보증 기간 판단" }, { name: "보증 연장 비용", description: "장비 보증 연장 비용 판단" }] })];
  if (prompt.includes("사전 컨텍스트를 찾는다")) {
    const parent = /판단|비용/.test(between(prompt, "ITEM")) && !between(prompt, "ITEM").startsWith("보증 조건");
    return ["prerequisites", JSON.stringify({ needs: parent ? [{ name: "보증 조건", description: "장비 보증 조건" }] : [] })];
  }
  if (prompt.includes("같은 내용을 가리키는 것을 묶고")) return ["dedupe", '{"groups":[],"existing":{}}'];
  if (prompt.includes("너는 컨텍스트 점검자다")) {
    const found = { fact: "보증 기간", source: 0, quote, volatile: false };
    const facts = between(prompt, "ITEM").startsWith("보증 연장 비용") ? [found, { fact: "보증 연장 비용", source: null, quote: null, volatile: false }] : [found];
    return ["assess", JSON.stringify({ facts: between(prompt, "PROVIDED").replace(/<\/?b>/g, "").includes(quote) ? facts : [{ fact: "보증 기간", source: null, quote: null, volatile: false }] })];
  }
  if (prompt.includes("새 조사 없이, 이미 받은 자료만으로")) return ["synthesize", "합성 컨텍스트: 보증 기간은 구입일로부터 3년이다."];
  if (prompt.includes("라우터다")) {
    const id = /(?:^|\n)\D{0,8}(\d+)[^\n]*시험 보증 문서/.exec(prompt)?.[1];
    return ["route", id ? `[${id}]` : "[]"];
  }
  if (prompt.includes("프로시저(분석 절차와 기준)")) return ["procedure", "[]"];
  return ["other", "가짜 답변"];
}

createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    const input = body ? JSON.parse(body) : {};
    if (request.url.endsWith("/embeddings")) {
      const data = [input.input].flat().map((text, index) => ({ index, embedding: Array.from({ length: 768 }, (_, i) => (i === (String(text).includes("보증") ? 0 : 1) ? 1 : 0)) }));
      response.writeHead(200, { "content-type": "application/json" });
      return response.end(JSON.stringify({ data }));
    }
    if (request.url.endsWith("/models")) {
      response.writeHead(200, { "content-type": "application/json" });
      return response.end('{"data":[{"id":"stub"}]}');
    }
    const prompt = input.messages?.[0]?.content ?? "";
    const [kind, content] = reply(prompt);
    console.log(kind, kind === "route" || kind === "other" ? JSON.stringify(prompt.slice(0, 300)) + " -> " + content : "");
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
}).listen(port, "127.0.0.1", () => console.log("stub", port));
