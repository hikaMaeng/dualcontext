// 헤드리스 브라우저 검증: 화면의 토큰 값이 API 의 장부와 같은지 본다.
// 사용: node test/20261125/tokens/browser.mjs <격리 인스턴스> <실행 번호> <배포 서버>
// 결과: test/20261125/tokens/verify/browser.json 과 PNG
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const [origin, runId, deployed] = process.argv.slice(2);
const require = createRequire(`${process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT}/package.json`);
const { chromium } = require(process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT);
const out = new URL("./verify/", import.meta.url);
mkdirSync(out, { recursive: true });
const shot = (name) => new URL(name, out).pathname.replace(/^\/([A-Za-z]:)/, "$1");

const checks = [];
const check = (name, actual, expected) => checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const api = async (base, path) => (await fetch(`${base}/api/admin${path}`)).json();
const digits = (text) => Number(text.replace(/[^\d]/g, ""));
const sum = (list, key) => list.reduce((total, entry) => total + entry[key], 0);

const browser = await chromium.launch(process.env.HEADLESS_BROWSER_EXECUTABLE ? { executablePath: process.env.HEADLESS_BROWSER_EXECUTABLE } : {});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1400 }, locale: "ko-KR" });
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  const run = await api(origin, `/runs/${runId}`);
  const usage = run.usage;
  const chat = usage.entries.filter((entry) => entry.kind === "chat");
  const embedding = usage.entries.filter((entry) => entry.kind === "embedding");

  await page.goto(`${origin}/#runs/${runId}`);
  const tokens = page.getByTestId("run-tokens");
  await tokens.waitFor();
  const text = async (id) => digits(await page.getByTestId(id).first().innerText());
  check("요약: 최종 컨텍스트", Number(await page.getByTestId("run-tokens-context").getAttribute("data-tokens")), usage.context.tokens);
  check("요약: 채팅 입력", await text("run-tokens-totals-chat-input"), sum(chat, "input"));
  check("요약: 채팅 출력", await text("run-tokens-totals-chat-output"), sum(chat, "output"));
  check("요약: 추론", await text("run-tokens-totals-reasoning"), sum(chat, "reasoning"));
  check("요약: 임베딩 입력", await text("run-tokens-totals-embedding-input"), sum(embedding, "input"));
  check("요약: 요청 수", await text("run-tokens-totals-calls"), sum(usage.entries, "calls"));

  await page.getByTestId("run-tokens-node-section").locator("> summary").click();
  const nodes = await page.getByTestId("run-tokens-node").evaluateAll((list) => list.map((node) => ({ id: node.dataset.node, input: Number(node.dataset.input), output: Number(node.dataset.output) })));
  check("노드별 입력의 합 = 전체", sum(nodes, "input"), sum(usage.entries, "input"));
  check("노드별 출력의 합 = 전체", sum(nodes, "output"), sum(usage.entries, "output"));
  check("노드별 구조에 중복 정리 키가 따로 없음", nodes.filter((node) => node.id.startsWith("dedupe")).length, 0);
  await page.getByTestId("run-tokens-node").first().locator("summary").click();
  await page.getByTestId("run-tokens-stage-section").locator("> summary").click();
  await page.getByTestId("run-tokens-researcher-section").locator("> summary").click();
  check("단계 표에 줄이 있음", (await page.getByTestId("run-tokens-stages").getByTestId("token-row").count()) > 5, true);
  await tokens.screenshot({ path: shot("summary.png") });

  const item = nodes.find((node) => node.id === "item:i1");
  const graphNode = page.getByTestId("run-node-item:i1");
  check("그래프 노드에 ↑↓ 표기", /↑\S+ ↓\S+/.test(await graphNode.getAttribute("aria-label")), true);
  await graphNode.click();
  const panel = page.getByTestId("run-node-panel");
  await panel.getByTestId("run-node-usage").waitFor();
  const own = usage.entries.filter((entry) => entry.node === "item:i1");
  check("노드 패널: 채팅 입력", await text("run-node-usage-totals-chat-input"), sum(own.filter((entry) => entry.kind === "chat"), "input"));
  check("노드 패널과 요약의 노드 값이 같음", item.input, sum(own, "input"));
  check("노드 패널: 컨텍스트 토큰", Number(await panel.getByTestId("run-node-usage-context").getAttribute("data-tokens")), usage.contexts["item:i1"].tokens);
  // 접힌 호출 구역을 모두 편다(하나를 누르면 :not([open]) 목록이 줄어들므로 앞에서부터 반복한다).
  const closed = panel.locator('[data-testid] > details:not([open]) > summary');
  while ((await closed.count()) > 0 && (await closed.first().isVisible())) await closed.first().click();
  const doc = await api(origin, `/runs/${runId}/nodes/${encodeURIComponent("item:i1")}`);
  const calls = ["prerequisitesCalls", "assessCalls", "synthesizeCalls", "calls"].flatMap((field) => doc[field] ?? []).filter((call) => call.tokens);
  // 아이템 패널은 이 아이템의 사전 요구 후보를 정리한 중복 정리 호출(별도 노드 문서)도 함께 보인다.
  calls.push(...(await api(origin, `/runs/${runId}/nodes/${encodeURIComponent("dedupe:0:2")}`)).calls);
  await panel.getByTestId("run-call-tokens").first().waitFor();
  const shown = await panel.getByTestId("run-call-tokens").evaluateAll((list) => list.map((node) => `${node.dataset.input}/${node.dataset.output}`).sort());
  check("노드 패널: 호출별 토큰", shown, calls.map((call) => `${call.tokens.input}/${call.tokens.output}`).sort());
  await page.screenshot({ path: shot("node.png"), fullPage: true });

  await page.goto(`${origin}/#runs`);
  const row = page.locator(`[data-testid="run-item"][data-run-id="${runId}"] [data-testid="run-item-tokens"]`);
  await row.waitFor();
  check("목록: 합계", [Number(await row.getAttribute("data-input")), Number(await row.getAttribute("data-output")), Number(await row.getAttribute("data-context"))], [sum(usage.entries, "input"), sum(usage.entries, "output"), usage.context.tokens]);
  await page.screenshot({ path: shot("list.png") });

  await page.goto(`${origin}/#router`);
  await page.getByTestId("preview-query").fill("보증 접수 방법");
  await page.getByTestId("preview-query").press("Enter");
  await page.getByTestId("preview-tokens").waitFor();
  check("라우팅 미리보기: 토큰 합계가 보임", (await text("preview-tokens-calls")) > 0, true);
  check("격리 인스턴스: 브라우저 오류 없음", errors.splice(0), []);

  // 배포 서버(실사용): 계측 전의 실행은 안내만 보이고 화면이 깨지지 않는다. 읽기만 한다.
  const old = (await api(deployed, "/runs?pageSize=1")).items[0];
  await page.goto(`${deployed}/#runs/${old.id}`);
  await page.getByTestId("run-tokens-empty").waitFor();
  await page.getByTestId("run-workbench").waitFor();
  check("배포 서버: 옛 실행의 토큰 안내", await page.getByTestId("run-tokens-empty").innerText(), "기록된 토큰 사용량이 없습니다.");
  check("배포 서버: 옛 실행 목록에는 토큰 항목 없음", old.tokens, undefined);
  await page.screenshot({ path: shot("deployed-old-run.png") });
  check("배포 서버: 브라우저 오류 없음", errors.splice(0), []);
} catch (error) {
  checks.push({ name: "예외", ok: false, actual: String(error), expected: null });
} finally {
  await browser.close();
}
const failed = checks.filter((entry) => !entry.ok);
writeFileSync(new URL("browser.json", out), JSON.stringify({ at: new Date().toISOString(), origin, runId: Number(runId), deployed, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
console.log(`checks ${checks.length - failed.length}/${checks.length}`);
for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual), "!=", JSON.stringify(entry.expected));
process.exitCode = failed.length > 0 ? 1 : 0;
