// (d) R3 화면 계약: 일부러 설명이 나쁜 조사원(행사 게시판 자료, 데이터는 냉각 설비 지침)으로
// 점검(LLM 단계) → 개선 제안 → 재측정(전 · 후 점검 두 개) → 분석 기록 저장을 화면으로 돌리고, 결과를 API 로 확인한다.
// 사용: HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node acceptance/browser-r3.mjs <임시 인스턴스 origin> <조사원 id> <이웃 조사원 id>
import { createRequire } from "node:module";
import { client, outDir, save, verdict, results } from "./lib.mjs";

const [origin, idText, neighborText] = process.argv.slice(2);
const id = Number(idText), neighbor = Number(neighborText);
const { api } = client(origin);
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT ?? "playwright");
const shot = (name) => `${outDir}r3-${name}.png`;

const set = [
  { text: "냉각수 교체 주기가 어떻게 돼?", purpose: "tune", expect: "select", kind: "manual" },
  { text: "열교환기 개스킷은 얼마마다 갈아?", purpose: "tune", expect: "select", kind: "manual" },
  { text: "냉각탑 송풍기 벨트는 몇 달마다 점검해?", purpose: "tune", expect: "select", kind: "manual" },
  { text: "플랜지 볼트 M20 조임 토크 알려줘", purpose: "tune", expect: "select", kind: "manual" },
  { text: "승계의 법률적 의미는?", purpose: "tune", expect: "avoid", kind: "neighbor", expectedOthers: [neighbor] },
  { text: "펌프 진동이 한계치를 넘으면 어떤 조치를 해?", purpose: "verify", expect: "select", kind: "manual" },
  { text: "설비 점검 기록은 몇 년 보관해?", purpose: "verify", expect: "select", kind: "manual" },
  { text: "오늘 점심 메뉴 추천해줘", purpose: "verify", expect: "avoid", kind: "unrelated" }
];
const existing = (await api(`/routing-queries?researcherId=${id}`)).json ?? [];
const missing = set.filter((q) => !existing.some((e) => e.text === q.text)).map((q) => ({ researcherId: id, expectedOthers: [], source: { generator: "manual" }, ...q }));
if (missing.length) verdict("점검 질의 세트 저장(조정 5 · 확인 3)", (await api("/routing-queries", { method: "POST", body: missing })).status === 201, { added: missing.length });
const before = (await api("/researchers")).json.find((r) => r.id === id);
const findingsBefore = (await api(`/routing-findings?targetKind=researcher&targetId=${id}`)).json ?? [];

const browser = await chromium.launch();
const errors = [];
let suggestResponse = null;
try {
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 1100 }, locale: "ko-KR" })).newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("response", async (r) => { if (r.url().endsWith("/authoring/suggest") && r.request().method() === "POST") suggestResponse = { status: r.status(), body: await r.json().catch(() => null) }; });
  await page.goto(`${origin}/#researchers/${id}`);
  const card = page.getByTestId("researcher-routing-card");
  await card.waitFor({ timeout: 60_000 });
  await card.scrollIntoViewIfNeeded();
  await card.getByTestId("routing-query").nth(set.length - 1).waitFor({ timeout: 30_000 });
  verdict("화면에 점검 질의 8개", (await card.getByTestId("routing-query").count()) === set.length);
  // 이 조사원의 열린 점검(앞선 실행이 남긴 것)이 있으면 화면이 그것을 현재 점검으로 보이고 시작을 막는다: 끝날 때까지 기다린다.
  const terminal = (prevId) => page.waitForFunction((prev) => {
    const el = document.querySelector('[data-testid="routing-check-current"]');
    if (!el) return prev === null;
    return el.getAttribute("data-check-id") !== String(prev) && ["done", "failed", "cancelled"].includes(el.getAttribute("data-status") ?? "");
  }, prevId, { timeout: 40 * 60_000, polling: 2000 });
  await terminal(null).catch(() => undefined);
  const prevCheck = await card.getByTestId("routing-check-current").getAttribute("data-check-id").catch(() => null);
  const llm = card.getByTestId("routing-check-stage-llm"), collect = card.getByTestId("routing-check-stage-collect");
  if (!(await llm.isChecked())) await llm.check({ force: true });
  if (await collect.isChecked()) await collect.uncheck({ force: true });
  verdict("점검 단계: LLM 켬 · 수집 끔", (await llm.isChecked()) && !(await collect.isChecked()), { llm: await llm.isChecked(), collect: await collect.isChecked() });
  const repeats = card.getByTestId("routing-check-repeats");
  if ((await repeats.inputValue()) !== "1") await repeats.fill("1");
  await card.getByTestId("routing-check-estimate").click();
  const estimate = card.getByTestId("routing-check-estimate-result");
  await estimate.waitFor({ timeout: 30_000 });
  verdict("예상 호출 수 표시", true, { embedding: await estimate.getAttribute("data-embedding"), chat: await estimate.getAttribute("data-chat") });
  await card.getByTestId("routing-check-start").click();
  const current = card.getByTestId("routing-check-current");
  await terminal(prevCheck);
  const checkId = Number(await current.getAttribute("data-check-id"));
  verdict("점검 끝남(LLM 단계)", (await current.getAttribute("data-status")) === "done", { checkId });
  await current.screenshot({ path: shot("check") });

  const improve = card.getByTestId("routing-improve-suggest");
  await improve.click();
  await Promise.race([card.getByTestId("routing-improvement").first().waitFor({ timeout: 15 * 60_000 }), card.getByTestId("routing-improve-empty").waitFor({ timeout: 15 * 60_000 })]);
  const count = await card.getByTestId("routing-improvement").count();
  verdict("개선 제안 받음", count > 0, { count, diagnoses: await card.getByTestId("routing-improvement").evaluateAll((els) => els.map((e) => e.getAttribute("data-diagnosis"))) });
  const verifyTexts = set.filter((q) => q.purpose === "verify").map((q) => q.text);
  const suggested = suggestResponse?.body?.improvements ?? [];
  verdict("제안이 확인용 질의를 보지 않음(조정용만)", suggested.every((s) => s.queries.every((q) => !verifyTexts.includes(q))), suggested.map((s) => ({ diagnosis: s.diagnosis, queries: s.queries, evidence: s.evidence?.length })));
  verdict("모든 제안에 근거", suggested.length > 0 && suggested.every((s) => (s.evidence ?? []).length > 0));
  if (count > 0) {
    // 설명을 바꾸는 제안을 먼저 고른다(없으면 첫 제안).
    const items = card.getByTestId("routing-improvement");
    let pick = 0;
    for (let i = 0; i < count; i++) if (await items.nth(i).getByTestId("routing-improvement-description").count()) { pick = i; break; }
    const item = items.nth(pick);
    const proposal = (await item.getByTestId("routing-improvement-description").innerText().catch(() => "")) || null;
    await item.getByTestId("routing-improvement-measure").click();
    await Promise.race([
      item.getByTestId("routing-improvement-recorded").waitFor({ timeout: 40 * 60_000 }),
      item.locator('[role="alert"]').first().waitFor({ timeout: 40 * 60_000 }),
      item.getByTestId("routing-improvement-measure").locator("xpath=..").getByText("실패").waitFor({ timeout: 40 * 60_000 })
    ]).catch(() => undefined);
    await page.waitForTimeout(1500);
    const checks = item.getByTestId("routing-improvement-checks");
    const beforeId = Number(await checks.getAttribute("data-before").catch(() => 0));
    const afterId = Number(await checks.getAttribute("data-after").catch(() => 0));
    const findingId = Number(await item.getByTestId("routing-improvement-recorded").getAttribute("data-finding-id").catch(() => 0));
    const worsened = await item.getByTestId("routing-improvement-worsened").getAttribute("data-metrics").catch(() => null);
    await item.screenshot({ path: shot("measure") });
    verdict("재측정: 전 · 후 점검 id 와 분석 기록 id 표시", beforeId > 0 && afterId > 0 && findingId > 0, { pick, proposal, beforeId, afterId, findingId, worsened });
    const b = (await api(`/authoring/checks/${beforeId}`)).json, a = (await api(`/authoring/checks/${afterId}`)).json;
    const f = ((await api(`/routing-findings?targetKind=researcher&targetId=${id}`)).json ?? []).find((x) => x.id === findingId);
    verdict("전 · 후 점검 모두 done, 같은 질의 세트, LLM 단계 포함", b?.status === "done" && a?.status === "done" && JSON.stringify(b.snapshot.queries) === JSON.stringify(a.snapshot.queries) && b.snapshot.stages.includes("llm"), { before: b?.snapshot?.draft?.description, after: a?.snapshot?.draft?.description });
    verdict("확인용 세트의 전 · 후 지표가 점검 기록에 있음", b?.result?.metrics?.verify && a?.result?.metrics?.verify, { verifyBefore: b?.result?.metrics?.verify, verifyAfter: a?.result?.metrics?.verify, tuneBefore: b?.result?.metrics?.tune, tuneAfter: a?.result?.metrics?.tune });
    verdict("분석 기록에 전 · 후 점검 id 와 확인용 지표", f && JSON.stringify(f).includes(String(beforeId)) && JSON.stringify(f).includes(String(afterId)), f);
    save("browser-r3-checks.json", { source: (await api(`/authoring/checks/${checkId}`)).json, before: b, after: a, finding: f });
  }
  await card.screenshot({ path: shot("card") });
} catch (error) {
  verdict("R3 화면 흐름: 예외 없이 끝난다", false, String(error).slice(0, 800));
} finally {
  await browser.close();
}
const after = (await api("/researchers")).json.find((r) => r.id === id);
verdict("저장된 조사원은 그대로(자동 저장 없음)", JSON.stringify(before) === JSON.stringify(after), { description: after?.description });
verdict("콘솔 · 페이지 오류 없음", errors.length === 0, errors.slice(0, 5));
save("browser-r3.json", { origin, id, findingsBefore: findingsBefore.length, suggest: suggestResponse, errors, results });
