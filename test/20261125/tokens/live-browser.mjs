// 배포 서버의 **실제 모델 실행** 화면 확인(읽기만 한다): 마우스오버 상세의 서버 · 모델, 노드 줄의 컨텍스트 표기, 낮은 창에서 상세가 창 안에 드는가.
// 사용: node test/20261125/tokens/live-browser.mjs <실행 번호>
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const runId = Number(process.argv[2]);
const origin = "http://127.0.0.1:18081";
const require = createRequire(`${process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT}/package.json`);
const { chromium } = require(process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT);
const out = new URL("./verify/", import.meta.url);
const shot = (name) => new URL(name, out).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const checks = [];
const check = (name, actual, expected) => checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const run = await (await fetch(`${origin}/api/admin/runs/${runId}`)).json();
const models = [...new Set(run.usage.requests.map((request) => `${request.model} @ ${request.server}`))];
const browser = await chromium.launch(process.env.HEADLESS_BROWSER_EXECUTABLE ? { executablePath: process.env.HEADLESS_BROWSER_EXECUTABLE } : {});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 700 }, locale: "ko-KR" });
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto(`${origin}/#runs/${runId}`);
  const totals = page.getByTestId("run-tokens-totals");
  await totals.waitFor();
  check("요약: 최종 컨텍스트 표기와 값", [(await totals.getByTestId("token-context").innerText()).startsWith("최종 컨텍스트"), Number(await totals.getByTestId("token-context").getAttribute("data-tokens"))], [true, run.usage.context.tokens]);
  for (const kind of ["chat", "embedding"]) {
    await page.mouse.move(0, 0);
    await page.getByTestId("token-tip").waitFor({ state: "detached" });
    await totals.getByTestId(`token-${kind}`).hover();
    const tip = page.getByTestId("token-tip");
    await tip.waitFor();
    const text = await tip.innerText();
    const model = models.find((entry) => entry.startsWith(kind === "chat" ? "qwen" : "embeddinggemma"));
    const other = models.find((entry) => entry !== model);
    check(`${kind} 상세: 보낸 서버 · 모델만`, [text.includes(model), text.includes(other)], [true, false]);
    const box = await tip.boundingBox();
    check(`${kind} 상세: 창(700px) 안에 있다`, box.y >= 0 && box.y + box.height <= 700 && box.x >= 0 && box.x + box.width <= 1400, true);
    await page.screenshot({ path: shot(`live-hover-${kind}.png`) });
  }
  await page.mouse.move(0, 0);
  await page.getByTestId("run-tokens-node-section").locator("> summary").click();
  const labels = await page.getByTestId("run-tokens-node").getByTestId("token-context").allInnerTexts();
  check("노드 줄: 「컨텍스트」(최종 아님)", [labels.length > 0, labels.every((label) => label.startsWith("컨텍스트"))], [true, true]);
  check("브라우저 오류 없음", errors, []);
} catch (error) {
  checks.push({ name: "예외", ok: false, actual: String(error), expected: null });
} finally {
  await browser.close();
}
const failed = checks.filter((entry) => !entry.ok);
writeFileSync(new URL("live-browser.json", out), JSON.stringify({ at: new Date().toISOString(), origin, runId, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
console.log(`checks ${checks.length - failed.length}/${checks.length}`);
for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual), "!=", JSON.stringify(entry.expected));
process.exitCode = failed.length > 0 ? 1 : 0;
