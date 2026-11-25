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
  const totals = page.getByTestId("run-tokens-totals");
  const tip = page.getByTestId("token-tip");
  const server = usage.requests[0].server;
  const attr = async (locator, name) => Number(await locator.getAttribute(name));
  const hover = async (locator) => {
    await page.mouse.move(0, 0);
    await tip.waitFor({ state: "detached" });
    await locator.hover();
    await tip.waitFor();
    return tip.innerText();
  };
  check("요약: 처음에는 상세가 없음", await tip.count(), 0);
  check("요약: 최종 컨텍스트", await attr(totals.getByTestId("token-context"), "data-tokens"), usage.context.tokens);
  check("요약: 채팅 입력 · 출력", [await attr(totals.getByTestId("token-chat"), "data-input"), await attr(totals.getByTestId("token-chat"), "data-output")], [sum(chat, "input"), sum(chat, "output")]);
  check("요약: 임베딩은 따로", await attr(totals.getByTestId("token-embedding"), "data-input"), sum(embedding, "input"));
  const brief = await totals.innerText();
  check("요약: 화면에는 수만(서버 · 모델 글이 없음)", brief.includes(server) || brief.includes("stub"), false);
  await tokens.screenshot({ path: shot("summary.png") });

  const chatTip = await hover(totals.getByTestId("token-chat"));
  check("채팅 상세: 서버 · 모델", chatTip.includes(`stub @ ${server}`), true);
  check("채팅 상세: 정확한 입력 수", chatTip.includes(sum(chat, "input").toLocaleString("en-US")), true);
  check("채팅 상세: 단계와 요청", [chatTip.includes("단계별"), chatTip.includes("요청별"), chatTip.includes("임베딩")], [true, true, false]);
  await page.screenshot({ path: shot("hover-chat.png") });
  const embeddingTip = await hover(totals.getByTestId("token-embedding"));
  check("임베딩 상세: 서버 · 모델과 입력", [embeddingTip.includes(`stub @ ${server}`), embeddingTip.includes(sum(embedding, "input").toLocaleString("en-US"))], [true, true]);
  await page.screenshot({ path: shot("hover-embedding.png") });
  check("컨텍스트 상세: 토크나이저", (await hover(totals.getByTestId("token-context"))).includes(usage.tokenizer), true);
  await page.mouse.move(0, 0);
  await tip.waitFor({ state: "detached" });
  await totals.getByTestId("token-chat").focus();
  check("키보드 포커스로도 상세가 열림", await tip.count(), 1);
  await page.keyboard.press("Escape");
  await page.mouse.move(0, 0);

  await page.getByTestId("run-tokens-node-section").locator("> summary").click();
  const nodes = await page.getByTestId("run-tokens-node").evaluateAll((list) => list.map((node) => {
    const value = (id, name) => Number(node.querySelector(`[data-testid="${id}"]`)?.getAttribute(name) ?? 0);
    return { id: node.dataset.node, input: value("token-chat", "data-input"), output: value("token-chat", "data-output"), embedding: value("token-embedding", "data-input") };
  }));
  check("노드별 채팅 입력의 합 = 전체", sum(nodes, "input"), sum(chat, "input"));
  check("노드별 채팅 출력의 합 = 전체", sum(nodes, "output"), sum(chat, "output"));
  check("노드별 임베딩의 합 = 전체", sum(nodes, "embedding"), sum(embedding, "input"));
  await tokens.screenshot({ path: shot("by-node.png") });

  const own = usage.entries.filter((entry) => entry.node === "item:i1");
  const graphNode = page.getByTestId("run-node-item:i1");
  check("그래프 노드에 채팅 ↑↓ · 임베딩 ◇", /↑\S+ ↓\S+( ◇\S+)?/.test(await graphNode.getAttribute("aria-label")), true);
  check("그래프 노드 마우스오버(title)에 서버 · 모델", (await graphNode.locator("> title").textContent()).includes(`stub @ ${server}`), true);
  await graphNode.click();
  const panel = page.getByTestId("run-node-panel");
  await panel.getByTestId("run-node-usage-badges").getByTestId("token-chat").waitFor();
  check("노드 패널: 채팅 입력", await attr(panel.getByTestId("run-node-usage").getByTestId("token-chat"), "data-input"), sum(own.filter((entry) => entry.kind === "chat"), "input"));
  check("노드 패널: 컨텍스트 토큰", await attr(panel.getByTestId("run-node-usage").getByTestId("token-context"), "data-tokens"), usage.contexts["item:i1"].tokens);
  const closed = panel.locator("[data-testid] > details:not([open]) > summary");
  while ((await closed.count()) > 0 && (await closed.first().isVisible())) await closed.first().click();
  const doc = await api(origin, `/runs/${runId}/nodes/${encodeURIComponent("item:i1")}`);
  const calls = ["prerequisitesCalls", "assessCalls", "synthesizeCalls", "calls"].flatMap((field) => doc[field] ?? []).filter((call) => call.tokens);
  // 아이템 패널은 이 아이템의 사전 요구 후보를 정리한 중복 정리 호출(별도 노드 문서)도 함께 보인다.
  calls.push(...(await api(origin, `/runs/${runId}/nodes/${encodeURIComponent("dedupe:0:2")}`)).calls);
  await panel.getByTestId("run-call-tokens").first().waitFor();
  const shown = await panel.getByTestId("run-call-tokens").evaluateAll((list) => list.map((node) => `${node.dataset.input}/${node.dataset.output} ${node.dataset.model} @ ${node.dataset.server}`).sort());
  check("노드 패널: 호출별 토큰 · 서버 · 모델", shown, calls.map((call) => `${call.tokens.input}/${call.tokens.output} ${call.model} @ ${call.server}`).sort());
  const callTip = await hover(panel.getByTestId("run-call-tokens").first());
  check("호출 상세: 서버 · 모델 · 출처", [callTip.includes(server), callTip.includes("stub"), callTip.includes("출처")], [true, true, true]);
  await page.screenshot({ path: shot("hover-call.png") });

  await page.goto(`${origin}/#runs`);
  const row = page.locator(`[data-testid="run-item"][data-run-id="${runId}"] [data-testid="run-item-tokens"]`);
  await row.waitFor();
  check("목록: 채팅 · 임베딩 · 컨텍스트", [await attr(row, "data-input"), await attr(row, "data-output"), await attr(row, "data-embedding"), await attr(row, "data-context")], [sum(chat, "input"), sum(chat, "output"), sum(embedding, "input"), usage.context.tokens]);
  check("목록 상세: 서버 · 모델", (await hover(row)).includes(`stub @ ${server}`), true);
  await page.screenshot({ path: shot("list.png") });

  await page.goto(`${origin}/#router`);
  await page.getByTestId("preview-query").fill("보증 접수 방법");
  await page.getByTestId("preview-query").press("Enter");
  await page.getByTestId("preview-tokens").waitFor();
  check("라우팅 미리보기: 토큰이 보임", (await page.getByTestId("preview-tokens").locator("[data-testid^=token-]").count()) > 0, true);
  check("격리 인스턴스: 브라우저 오류 없음", errors.splice(0), []);

  // 배포 서버(실사용): 계측 전의 실행은 안내만 보이고 화면이 깨지지 않는다. 읽기만 한다.
  // 진행 중이거나 새로 계측된 실행이 앞에 있을 수 있어 장부 없는 가장 최근 실행을 고른다.
  const old = (await api(deployed, "/runs?pageSize=50")).items.find((entry) => !entry.tokens);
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
