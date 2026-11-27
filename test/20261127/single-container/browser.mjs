// 헤드리스 브라우저 검증(단일 컨테이너 배포): 크롤러 조사원 화면이 새 안내 문구와 크롤 상태를 보이고,
// 화면의 「지금 크롤」이 내장 크롤러로 끝까지 도는지, 그 값이 관리자 API 와 같은지 본다.
// 사용: HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261127/single-container/browser.mjs <배포 서버>
// 결과: ./verify/browser.json 과 PNG. 크롤러 조사원의 캐시를 다시 크롤한다.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const [origin] = process.argv.slice(2);
const require = createRequire(`${process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT}/package.json`);
const { chromium } = require(process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT);
const out = new URL("./verify/", import.meta.url);
mkdirSync(out, { recursive: true });
const shot = (name) => fileURLToPath(new URL(name, out));
const api = async (path) => (await fetch(`${origin}/api/admin${path}`)).json();

const checks = [];
const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });

const researchers = await api("/researchers");
const list = Array.isArray(researchers) ? researchers : researchers.items ?? researchers.researchers;
const crawler = list.find((item) => item.type === "crawler");
if (!crawler) throw new Error("no crawler researcher on the server");

const browser = await chromium.launch(process.env.HEADLESS_BROWSER_EXECUTABLE ? { executablePath: process.env.HEADLESS_BROWSER_EXECUTABLE } : {});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1600 }, locale: "ko-KR" });
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));

  await page.goto(`${origin}/#researchers/${crawler.id}`);
  const fields = page.getByTestId("crawler-fields");
  await fields.waitFor();
  const hint = await fields.innerText();
  check("안내 문구가 내장 크롤러를 말한다", hint.includes("내장 크롤러") && !hint.includes("크롤러 컨테이너"), hint.slice(0, 80));

  const panel = page.getByTestId("crawler-status");
  const before = await api(`/researchers/${crawler.id}/crawl`);
  const started = page.waitForResponse((response) => response.url().endsWith(`/researchers/${crawler.id}/crawl`) && response.request().method() === "POST");
  await panel.getByRole("button", { name: "지금 크롤" }).click();
  check("지금 크롤 요청이 받아들여진다", (await started).status() === 202, (await started).status());

  let after = before;
  for (let i = 0; i < 120; i += 1) {
    await page.waitForTimeout(1000);
    after = await api(`/researchers/${crawler.id}/crawl`);
    if (!after.running && after.finishedAt !== before.finishedAt) break;
  }
  check("크롤이 성공으로 끝난다", after.status === "ok" && !after.error && after.finishedAt !== before.finishedAt, { status: after.status, error: after.error, pages: after.pages, chunks: after.chunks, startedAt: after.startedAt, finishedAt: after.finishedAt });
  check("페이지 · 조각이 있다", after.pages > 0 && after.chunks > 0, { pages: after.pages, chunks: after.chunks });

  await page.reload();
  await panel.waitFor();
  await panel.getByText(`${after.pages}`).first().waitFor();
  const text = await panel.innerText();
  check("화면의 페이지 · 조각 수가 API 와 같다", text.includes(`페이지 ${after.pages}`) && text.includes(`조각 ${after.chunks}`), text.replace(/\s+/g, " "));
  await page.screenshot({ path: shot("crawler-researcher.png"), fullPage: true });
  check("브라우저 오류 없음", errors.length === 0, errors);
} finally {
  await browser.close();
}

const failed = checks.filter((item) => !item.ok);
writeFileSync(new URL("browser.json", out), `${JSON.stringify({ origin, researcherId: crawler.id, checks, failed: failed.length }, null, 2)}\n`);
for (const item of checks) console.log(`${item.ok ? "ok  " : "FAIL"} ${item.name} ${JSON.stringify(item.detail)}`);
process.exit(failed.length === 0 ? 0 : 1);
