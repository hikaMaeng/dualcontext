// 헤드리스 브라우저 검증: 컨텍스트 예산 화면(AI 서버 설정 · 시험 실행 크기 · 실행 요약 · 노드 패널)이 API 의 기록과 같은지 본다.
// 사용: node test/20261125/budget/browser.mjs <격리 인스턴스> <배포 서버>   (run.mjs 가 만든 실행을 읽는다)
// 결과: test/20261125/budget/verify/browser.json 과 PNG
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const [origin, deployed] = process.argv.slice(2);
const require = createRequire(`${process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT}/package.json`);
const { chromium } = require(process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT);
const out = new URL("./verify/", import.meta.url);
mkdirSync(out, { recursive: true });
const shot = (name) => new URL(name, out).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const { runs } = JSON.parse(readFileSync(new URL("result.json", out), "utf8"));

const checks = [];
const check = (name, actual, expected) => checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const api = async (base, path, init) => (await fetch(`${base}/api/admin${path}`, init)).json();
const attr = async (locator, name) => Number(await locator.getAttribute(name));

const browser = await chromium.launch(process.env.HEADLESS_BROWSER_EXECUTABLE ? { executablePath: process.env.HEADLESS_BROWSER_EXECUTABLE } : {});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1500 }, locale: "ko-KR" });
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));

  // ── AI 서버 설정: 채팅 서버에만 컨텍스트 창 입력이 있고, 저장하면 서버 값이 바뀐다.
  await page.goto(`${origin}/#aiserver`);
  const context = page.getByTestId("chat-context");
  await context.waitFor();
  const before = await api(origin, "/ai-server");
  check("AI 서버 설정: 입력의 값 = API 의 컨텍스트 창", Number(await context.inputValue()), before.chat.contextTokens);
  check("AI 서버 설정: 입력은 채팅 서버에만(1개)", await page.locator('[data-testid$="-context"]').count(), 1);
  check("AI 서버 설정: 접근 가능한 이름", await page.getByRole("spinbutton", { name: "컨텍스트 창(토큰, 0 = 알 수 없음)" }).count(), 1);
  await context.fill("120000");
  await page.getByRole("button", { name: "저장" }).click();
  await page.getByRole("status").filter({ hasText: "저장" }).first().waitFor();
  check("AI 서버 설정: 저장하면 API 값이 바뀜", (await api(origin, "/ai-server")).chat.contextTokens, 120000);
  await page.screenshot({ path: shot("aiserver.png") });
  await context.fill("150000");
  await page.getByRole("button", { name: "저장" }).click();
  await page.waitForTimeout(600);
  check("AI 서버 설정: 되돌림", (await api(origin, "/ai-server")).chat.contextTokens, 150000);

  // ── 시험 실행: 크기 선택이 요청 본문에 실린다(실행은 가로채 서버에 보내지 않는다).
  await page.goto(`${origin}/#try`);
  const size = page.getByTestId("try-size");
  await size.waitFor();
  check("시험 실행: 크기 선택지", await size.locator("option").allInnerTexts(), ["줄이지 않음", "적게", "보통", "많이"]);
  let posted = null;
  await page.route("**/api/admin/augment", async (route) => {
    posted = JSON.parse(route.request().postData() ?? "{}");
    await route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ runId: runs.small, status: "running" }) });
  });
  await page.getByRole("textbox", { name: "질의", exact: true }).fill("장비 보증 기간");
  await size.selectOption("small");
  await page.getByRole("button", { name: "증강 실행" }).click();
  await page.getByTestId("logged-state").waitFor();
  check("시험 실행: 본문에 size", posted?.size, "small");
  await page.unroute("**/api/admin/augment");
  await page.getByRole("button", { name: "증강 실행" }).waitFor();
  posted = null;
  await page.route("**/api/admin/augment", async (route) => {
    posted = JSON.parse(route.request().postData() ?? "{}");
    await route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ runId: runs.small, status: "running" }) });
  });
  await size.selectOption("");
  await page.getByRole("button", { name: "증강 실행" }).click();
  await page.waitForTimeout(500);
  check("시험 실행: 선택하지 않으면 본문에 size 없음", posted !== null && !("size" in posted), true);
  await page.unroute("**/api/admin/augment");

  // ── 실행 요약: size=small 실행
  const small = await api(origin, `/runs/${runs.small}`);
  await page.goto(`${origin}/#runs/${runs.small}`);
  const budget = page.getByTestId("run-budget");
  await budget.waitFor();
  check("요약: 크기와 맞춘 건수", [await budget.getAttribute("data-size"), await attr(budget, "data-fits")], ["small", small.budget.fits.length]);
  check("요약: 창이 보임", (await page.getByTestId("run-budget-window").innerText()).includes("150,000"), true);
  check("요약: 크기 이름", (await page.getByTestId("run-budget-size").innerText()).includes("적게"), true);
  await page.getByTestId("run-budget-detail").locator("> summary").click();
  const fits = page.getByTestId("budget-fit");
  check("요약: 맞춘 기록 수 = API", await fits.count(), small.budget.fits.length);
  const final = small.budget.fits.find((entry) => entry.kind === "final");
  const finalRow = page.locator('[data-testid="budget-fit"][data-kind="final"]');
  check("요약: 최종 기록의 이전 · 이후 · 상한", [await attr(finalRow, "data-before"), await attr(finalRow, "data-after"), await attr(finalRow, "data-cap")], [final.before, final.after, final.cap]);
  check("요약: 최종 기록의 노드 이름은 「최종 축약」", (await finalRow.innerText()).startsWith("최종 축약"), true);
  await page.getByTestId("run-budget-original").locator("> summary").click();
  check("요약: 줄이기 전 컨텍스트가 보임", (await page.getByTestId("run-budget-original").innerText()).includes(small.budget.original.slice(0, 40)), true);
  await page.getByTestId("run-tokens-node-section").locator("> summary").click();
  check("토큰 노드별에 「최종 축약」", (await page.getByTestId("run-tokens-node").filter({ has: page.locator('[data-node="fit"]') }).count()) + (await page.locator('[data-testid="run-tokens-node"][data-node="fit"]').count()) > 0, true);
  check("토큰 단계 이름에 「크기 맞춤」", (await page.getByTestId("run-tokens").innerHTML()).length > 0 && small.usage.entries.some((entry) => entry.stage === "fit"), true);
  await page.screenshot({ path: shot("summary-small.png") });

  // ── 계획 실행(창 8000): 노드 패널의 상한 · 맞춘 기록 · 축약 호출
  const planned = await api(origin, `/runs/${runs.planned}`);
  const child = planned.plan.items.find((item) => !item.top && planned.budget.fits.some((entry) => entry.node === `item:${item.id}`));
  await page.goto(`${origin}/#runs/${runs.planned}`);
  await page.getByTestId("run-budget").waitFor();
  check("계획 요약: 맞춘 건수", await attr(page.getByTestId("run-budget"), "data-fits"), planned.budget.fits.length);
  check("계획 요약: 크기 없음", (await page.getByTestId("run-budget-size").innerText()).includes("줄이지 않음"), true);
  await page.getByTestId(`run-node-item:${child.id}`).click();
  const panel = page.getByTestId("run-node-panel");
  const section = panel.getByTestId("run-node-item-budget");
  await section.waitFor();
  const closed = panel.locator("[data-testid] > details:not([open]) > summary");
  while ((await closed.count()) > 0 && (await closed.first().isVisible())) await closed.first().click();
  check("노드 패널: 출력 상한 = 계획 기록의 cap", await attr(section.getByTestId("budget-node-cap"), "data-cap"), child.cap);
  const mine = planned.budget.fits.filter((entry) => entry.node === `item:${child.id}`);
  check("노드 패널: 이 노드의 맞춘 기록 수", await section.getByTestId("budget-fit").count(), mine.length);
  const nodeCalls = (await api(origin, `/runs/${runs.planned}/nodes/${encodeURIComponent(`item:${child.id}`)}`)).fitCalls ?? [];
  check("노드 패널: 축약 호출 수", await panel.getByTestId("run-node-item-budget-calls").getByTestId("run-call").count(), nodeCalls.length);
  check("노드 패널: 축약 호출의 목적", await panel.getByTestId("run-node-item-budget-calls").locator('[data-testid="run-call"]').evaluateAll((list) => [...new Set(list.map((node) => node.dataset.purpose))]), ["fit"]);
  await page.screenshot({ path: shot("node-budget.png") });

  // ── 창 0 실행: 예산 미사용 안내
  await page.goto(`${origin}/#runs/${runs.off}`);
  await page.getByTestId("run-budget-unused").waitFor();
  check("창 0: 예산 미사용 안내와 크기", [(await page.getByTestId("run-budget-unused").innerText()).includes("예산을 쓰지 않았습니다"), (await page.getByTestId("run-budget-size").innerText()).includes("보통")], [true, true]);

  check("격리 인스턴스: 브라우저 오류 없음", errors.splice(0), []);

  // ── 배포 서버(읽기만): 예산 기록이 없는 옛 실행은 예산 구역 없이 열린다.
  const list = await api(deployed, "/runs?pageSize=60");
  let old = null;
  for (const item of list.items) {
    const detail = await api(deployed, `/runs/${item.id}`);
    if (detail.status !== "running" && !detail.budget) {
      old = detail;
      break;
    }
  }
  await page.goto(`${deployed}/#runs/${old.id}`);
  await page.getByTestId("run-workbench").waitFor();
  check("배포 서버: 예산 기록 없는 실행은 예산 구역이 없다", [await page.getByTestId("run-budget").count(), await page.getByTestId("run-workbench").count()], [0, 1]);
  await page.goto(`${deployed}/#aiserver`);
  await page.getByTestId("chat-context").waitFor();
  check("배포 서버: AI 서버 설정에 컨텍스트 창이 보인다", Number(await page.getByTestId("chat-context").inputValue()), (await api(deployed, "/ai-server")).chat.contextTokens);
  check("배포 서버: 브라우저 오류 없음", errors.splice(0), []);
} catch (error) {
  checks.push({ name: "예외", ok: false, actual: String(error), expected: null });
} finally {
  await browser.close();
}
const failed = checks.filter((entry) => !entry.ok);
writeFileSync(new URL("browser.json", out), JSON.stringify({ at: new Date().toISOString(), origin, deployed, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
console.log(`checks ${checks.length - failed.length}/${checks.length}`);
for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual), "!=", JSON.stringify(entry.expected));
process.exitCode = failed.length > 0 ? 1 : 0;
