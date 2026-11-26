import assert from "node:assert/strict";
import test from "node:test";
import { cleanText, cutToFit, fitText, keysOf, sourceKeys, type FitPorts } from "./index.js";
import { trimMaterials } from "./materials/index.js";
import { writerFailureNotice } from "../write/failure/index.js";
import type { Pair } from "../../common/index.js";

/** 시험용 토큰 수: 네 글자에 한 토큰(올림). */
const count = (text: string) => Math.ceil(text.length / 4);
const ports = (compress?: FitPorts["compress"]): FitPorts => ({ count, ...(compress ? { compress } : {}) });

const document = [
  "# 참고 자료",
  "",
  "질의: Qwen3 서버의 컨텍스트 창은 몇 토큰인가",
  "",
  "## 조사원: 사내 문서",
  "",
  "[R1-1] 모델 사양 (질의와의 유사도 0.91)\nQwen3 서버의 컨텍스트 창은 150000 토큰이고 동시 슬롯은 4개다. 단 슬롯당 창은 37500 이다.",
  "",
  "[R1-2] 운영 메모\n배포는 매주 목요일에 한다. 점심은 12시 30분이다. 회식은 분기마다 한다. 커피는 3층에 있다.",
  "",
  "[R1-3] 장애 이력\n2026-03-14 에 OOM 이 발생했다. 원인은 maxProvidedChars 설정이었다. 그 밖에는 특이사항이 없다.",
  "",
  "분석 관점(질문에 맞지 않으면 쓰지 않는다):\n- 사양 확인",
  "",
  "[R1-2] 운영 메모\n배포는 매주 목요일에 한다. 점심은 12시 30분이다. 회식은 분기마다 한다. 커피는 3층에 있다."
].join("\n");

test("keysOf: 출처 번호, 두 자리 이상 수, 식별자를 잡고 평범한 낱말과 한 자리 수는 잡지 않는다", () => {
  const keys = keysOf("[R12-3] maxProvidedChars 는 3000 이고 3개 중 1 번째, Qwen3, API, 12.5%, hello");
  for (const key of ["[R12-3]", "maxProvidedChars", "3000", "Qwen3", "API", "12.5"]) assert.ok(keys.has(key), key);
  for (const key of ["hello", "3", "1"]) assert.ok(!keys.has(key), key);
});

test("cleanText: 같은 단락의 되풀이와 틀 문구를 지우고 머리글은 남긴다", () => {
  const cleaned = cleanText(document, ["분석 관점"]);
  assert.equal(cleaned.split("[R1-2] 운영 메모").length - 1, 1);
  assert.ok(!cleaned.includes("분석 관점"));
  assert.ok(cleaned.includes("## 조사원: 사내 문서"));
});

test("fitText: 상한 안이면 그대로(as-is), 모델도 부르지 않는다", async () => {
  let called = 0;
  const result = await fitText({ text: "짧은 글 150000", cap: 100, query: "q" }, ports(async () => (called += 1, "x")));
  assert.equal(result.method, "as-is");
  assert.equal(result.text, "짧은 글 150000");
  assert.equal(called, 0);
});

test("fitText: 되풀이만 지워도 들어가면 cleaned, 모델을 부르지 않는다", async () => {
  const cleaned = cleanText(document, ["분석 관점"]);
  let called = 0;
  const result = await fitText({ text: document, cap: count(cleaned), query: "q", frames: ["분석 관점"] }, ports(async () => (called += 1, "x")));
  assert.equal(result.method, "cleaned");
  assert.equal(called, 0);
});

test("fitText: 모델 축약이 상한 안이고 질의 표기를 남기며 새 수가 없으면 그대로 쓴다", async () => {
  const prompts: string[] = [];
  const summary = "[R1-1] Qwen3 서버의 컨텍스트 창은 150000 토큰, 슬롯 4개, 슬롯당 37500. [R1-3] 2026-03-14 OOM, 원인 maxProvidedChars.";
  const result = await fitText({ text: document, cap: count(summary) + 5, query: "Qwen3 서버의 컨텍스트 창은 몇 토큰인가" }, ports(async (prompt) => (prompts.push(prompt), summary)));
  assert.equal(result.method, "compressed");
  assert.equal(result.attempts, 1);
  assert.equal(result.added, 0);
  assert.ok(result.priority.kept === result.priority.total, `${result.priority.kept}/${result.priority.total}`);
  assert.ok(prompts[0].includes("<<<자료") && prompts[0].includes("[R12-1] 형식"));
});

test("fitText: 첫 축약이 원문에 없는 수를 지어내면 빠진 표기와 함께 다시 시키고, 두 번째가 맞으면 그것을 쓴다", async () => {
  const prompts: string[] = [];
  const bad = "Qwen3 창은 200000 토큰이다.";
  const good = "[R1-1] Qwen3 창 150000 토큰, 슬롯 4개, 슬롯당 37500.";
  const outputs = [bad, good];
  const result = await fitText({ text: document, cap: count(good) + 5, query: "Qwen3 컨텍스트 창" }, ports(async (prompt) => (prompts.push(prompt), outputs.shift() as string)));
  assert.equal(result.method, "compressed");
  assert.equal(result.attempts, 2);
  assert.equal(result.text, good);
  assert.ok(prompts[1].includes("200000"));
  assert.ok(prompts[1].includes("빠진 표기"));
});

test("fitText: 축약이 계속 상한을 넘으면 단락 덜어내기로 가고 결과는 항상 상한 안이다", async () => {
  const cap = 60;
  const result = await fitText({ text: document, cap, query: "Qwen3 서버의 컨텍스트 창" }, ports(async () => "너무 길다 ".repeat(200)));
  assert.equal(result.method, "cut");
  assert.ok(result.after <= cap, `${result.after} <= ${cap}`);
  assert.ok(result.text.includes("150000"));
  assert.match(result.text, /…\(\d+개 단락 생략\)/);
});

test("fitText: 모델 호출이 실패하면 error 를 남기고 덜어내기로 간다", async () => {
  const result = await fitText({ text: document, cap: 60, query: "Qwen3" }, ports(async () => {
    throw new Error("서버 꺼짐");
  }));
  assert.equal(result.method, "cut");
  assert.equal(result.error, "서버 꺼짐");
});

test("fitText: 모델이 없으면 덜어내기만 한다", async () => {
  const result = await fitText({ text: document, cap: 80, query: "Qwen3 컨텍스트 창" }, ports());
  assert.equal(result.method, "cut");
  assert.equal(result.attempts, 0);
  assert.ok(result.after <= 80);
});

test("cutToFit: 질의에 닿는 단락을 먼저 담고 원래 순서로 잇는다. 머리글을 함께 담는다", () => {
  const cut = cutToFit(document, 70, "Qwen3 컨텍스트 창", count);
  assert.ok(count(cut) <= 70);
  assert.ok(cut.indexOf("[R1-1]") >= 0);
  assert.ok(cut.indexOf("운영 메모") < 0 || cut.indexOf("[R1-1]") < cut.indexOf("운영 메모"));
  assert.ok(cut.includes("## 조사원: 사내 문서"));
});

test("cutToFit: 한 덩어리짜리 긴 글도 일부를 남긴다(문장 · 글자 단위로 나눈다)", () => {
  const long = "가".repeat(4000);
  const cut = cutToFit(long, 100, "가", count);
  assert.ok(cut !== "" && count(cut) <= 100);
});

test("sourceKeys: 질의에 닿는 단락의 표기만 priority", () => {
  const { all, priority } = sourceKeys(document, "Qwen3 컨텍스트 창");
  assert.ok(priority.has("150000") && priority.has("37500"));
  assert.ok(all.has("2026") || all.has("12") || all.size > priority.size);
  assert.ok(!priority.has("[R1-3]"));
});

const researcher = (id: number) => ({ id, name: `r${id}`, description: "", keywords: [], enabled: true, type: "folder" as const, config: {}, procedureIds: [], defaultProcedureId: null, groupId: 1 });
const pair = (id: number, texts: string[]): Pair => ({ researcher: researcher(id), procedure: null, materials: texts.map((text, index) => ({ title: `t${id}-${index}`, text })) });

test("trimMaterials: 조사원 몫 = 예산 / 조사원 수. 아무도 넘지 않으면 받은 배열 그대로", () => {
  const pairs = [pair(1, ["가나다라"]), pair(2, [])];
  const result = trimMaterials(pairs, 1000, count);
  assert.deepEqual([result.share, result.cut], [500, []]);
  assert.equal(result.pairs, pairs);
});

test("trimMaterials: 몫을 넘는 조사원만 순위대로 담다가 넘치는 자료의 뒤를 자른다. 남는 몫은 넘기지 않고, 자료 없는 조사원도 수에 넣는다", () => {
  const big = "가".repeat(2000);
  const small = pair(2, ["나".repeat(100)]);
  const pairs = [pair(1, [big, big, big]), small, pair(3, []), pair(4, []), pair(5, [])];
  const result = trimMaterials(pairs, 5000, count);
  assert.equal(result.share, 1000);
  assert.deepEqual(result.cut.map((entry) => entry.name), [pairs[0].researcher.name]);
  assert.ok(result.cut[0].after <= 1000 && result.cut[0].after > 990 && result.cut[0].before > 1500);
  const kept = result.pairs[0].materials;
  assert.equal(kept.length, 2);
  assert.equal(kept[0].text, big);
  assert.ok(big.startsWith(kept[1].text.split("\n")[0]) && /…\(이하 \d+자 생략\)$/.test(kept[1].text));
  assert.equal(result.pairs[1].materials, small.materials);
});

test("trimMaterials: 같은 조사원의 쌍은 한 번만 세고 같은 잘린 자료를 본다. 서로게이트 쌍은 가르지 않는다", () => {
  const first = pair(1, ["😀".repeat(500)]);
  const result = trimMaterials([first, { ...first }], 101, count);
  assert.equal(result.share, 101);
  assert.deepEqual(result.pairs[0].materials, result.pairs[1].materials);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(result.pairs[0].materials[0].text));
});

test("keysOf: 주소(스킴 · 도메인/경로 · 퍼센트 인코딩)의 조각은 표기로 세지 않는다", () => {
  const keys = keysOf("출처 https://www.lawtalk.co.kr/posts/153998?x=EC%A0%9C 와 albup.co.kr/page/column_detail.php 그리고 본문의 보증금 2000 만원, maxItems");
  assert.ok(keys.has("2000") && keys.has("maxItems"));
  for (const noise of ["153998", "EC", "A0", "9C", "column_detail", "lawtalk"]) assert.ok(!keys.has(noise), noise);
});

test("fitText: 축약이 덜어내기보다 표기를 적게 남기고 기준의 절반에도 못 미치면 다시 시키지 않는다(호출 하나가 수 분이다)", async () => {
  let called = 0;
  // 상한 안이지만 질의에 닿는 표기를 거의 남기지 않는 요약. 덜어내기는 원문 그대로의 단락을 담는다.
  const result = await fitText({ text: document, cap: 70, query: "Qwen3 서버의 컨텍스트 창" }, ports(async () => (called += 1, "요약: 서버 창에 대한 이야기.")));
  assert.equal(called, 1);
  assert.equal(result.method, "cut");
  assert.ok(result.after <= 70);
});

test("fitText: 지어낸 수가 있으면 표기 보존과 무관하게 다시 시킨다", async () => {
  let called = 0;
  const outputs = ["창은 987654 토큰이다.", "창은 150000 토큰, 슬롯 4개."];
  const result = await fitText({ text: document, cap: 60, query: "Qwen3 컨텍스트 창" }, ports(async () => (called += 1, outputs.shift() as string)));
  assert.equal(called, 2);
  assert.ok(result.after <= 60);
});

test("fitText: 덜어내기의 생략 표지 수(N개 단락 생략)는 새 수치가 아니다. 표기를 하나도 안 남긴 축약은 덜어내기를 이기지 못한다", async () => {
  const lines = Array.from({ length: 40 }, (_unused, index) => `[R7-${index + 1}] 사양 ${index}\n서버 ${index} 의 창은 ${150000 + index} 토큰이다. ` + "배경 설명이 이어진다. ".repeat(12)).join("\n\n");
  const result = await fitText({ text: lines, cap: 200, query: "서버 창 토큰" }, ports(async () => "서버 창에 대한 일반적인 이야기를 정리한 요약이다."));
  assert.equal(result.method, "cut");
  assert.equal(result.added, 0);
  assert.ok(result.priority.kept > 0);
  assert.ok(!keysOf("…(37개 단락 생략)").has("37"));
});

const failed = `${writerFailureNotice("prompt is 212646 tokens,\nover the input limit")}\n\n${document}`;

test("fitText: 라이터 실패 표지는 단락 덜어내기에서도 맨 앞에 남고 결과는 상한 안이다. 축약 프롬프트에는 싣지 않는다", async () => {
  const prompts: string[] = [];
  const result = await fitText({ text: failed, cap: 80, query: "Qwen3 서버의 컨텍스트 창" }, ports(async (prompt) => (prompts.push(prompt), "너무 길다 ".repeat(200))));
  assert.equal(result.method, "cut");
  assert.ok(result.text.startsWith("[라이터 LLM 호출 실패: prompt is 212646 tokens, over the input limit - 기본 조립으로 대체]\n"));
  assert.ok(result.after <= 80);
  assert.equal(result.before, count(failed));
  assert.ok(prompts.length > 0 && prompts.every((prompt) => !prompt.includes("라이터 LLM 호출 실패")));
});

test("fitText: 모델 축약이 표지를 빼도 남는다. 표지가 여럿이면 한 줄로 합치고, 다시 맞춰도 말이 겹치지 않는다", async () => {
  const twice = `${failed}\n\n## 다음\n\n${writerFailureNotice("timeout")}\n\n${document}`;
  const summary = "[R1-1] Qwen3 서버의 컨텍스트 창은 150000 토큰, 슬롯 4개, 슬롯당 37500. [R1-3] 2026-03-14 OOM, 원인 maxProvidedChars.";
  const first = await fitText({ text: twice, cap: count(summary) + 60, query: "Qwen3 서버의 컨텍스트 창은 몇 토큰인가" }, ports(async () => summary));
  assert.equal(first.method, "compressed");
  assert.equal(first.text.split("라이터 LLM 호출 실패").length - 1, 1);
  const again = await fitText({ text: `${first.text}\n\n${writerFailureNotice("timeout")}\n\n${document}`, cap: count(summary) + 60, query: "Qwen3" }, ports(async () => summary));
  assert.equal(again.text.split("다른 구간에도 같은 실패가 있다").length - 1, 1);
});

test("fitText: 상한 안의 글은 표지가 있어도 그대로이고, 결정적 축소로 빠지는 섹션의 표지는 올리지 않는다", async () => {
  const kept = await fitText({ text: failed, cap: count(failed), query: "q" }, ports());
  assert.equal(kept.text, failed);
  const nested = `${document}\n\n## 아래 단계\n\n${writerFailureNotice("timeout")}`;
  const reduced = await fitText({ text: nested, cap: count(document), query: "q", reduce: (text) => text.split("\n\n## 아래 단계")[0] }, ports());
  assert.ok(!reduced.text.includes("라이터 LLM 호출 실패"));
});
