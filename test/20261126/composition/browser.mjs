// 헤드리스 브라우저 검증: 토큰 구성 화면(실행 상세 · 합산 · 비교)이 장부 · API 의 값과 같은지 본다.
// 사용: node test/20261126/composition/browser.mjs <격리 인스턴스> <배포 서버>
// 결과: test/20261126/composition/verify/browser.json 과 PNG
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const [origin, deployed] = process.argv.slice(2);
const require = createRequire(`${process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT}/package.json`);
const { chromium } = require(process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT);
const out = new URL("./verify/", import.meta.url);
mkdirSync(out, { recursive: true });
const shot = (name) => new URL(name, out).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const { runs } = JSON.parse(readFileSync(new URL("../../20261125/budget/verify/result.json", import.meta.url), "utf8"));

const checks = [];
const check = (name, actual, expected) => checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const api = async (base, path) => (await fetch(`${base}/api/admin${path}`)).json();
const tokens = (list) => list.reduce((total, entry) => total + entry.input + entry.output, 0);
const generationOf = (usage) => usage.entries.filter((entry) => entry.kind === "chat" && entry.stage !== "run-search" && !["answer:before", "answer:after"].includes(entry.node));
const rowsOf = (locator) => locator.evaluateAll((list) => list.map((row) => ({ ...row.dataset, name: row.querySelector("th")?.innerText ?? "" })));

const browser = await chromium.launch(process.env.HEADLESS_BROWSER_EXECUTABLE ? { executablePath: process.env.HEADLESS_BROWSER_EXECUTABLE } : {});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1800 }, locale: "ko-KR" });
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));

  // ── 실행 상세의 토큰 구성
  const planned = await api(origin, `/runs/${runs.planned}`);
  await page.goto(`${origin}/#runs/${runs.planned}`);
  const section = page.getByTestId("run-composition");
  await section.locator("> summary").click();
  await section.getByTestId("token-composition").waitFor();
  const generation = generationOf(planned.usage);
  const whole = tokens(generation);
  const stageRows = await rowsOf(section.getByTestId("composition-stage-row"));
  const expected = {};
  for (const entry of generation) expected[entry.stage] = (expected[entry.stage] ?? 0) + entry.input + entry.output;
  check("상세: 공정 줄의 토큰 = 장부에서 더한 값", Object.fromEntries(stageRows.map((row) => [row.key, Number(row.input) + Number(row.output)]).sort()), Object.fromEntries(Object.entries(expected).sort()));
  check("상세: 비중 합 = 1", Math.abs(stageRows.reduce((total, row) => total + Number(row.share), 0) - 1) < 1e-9, true);
  check("상세: 많이 쓴 순", stageRows.map((row) => row.key), [...stageRows].sort((x, y) => Number(y.input) + Number(y.output) - Number(x.input) - Number(x.output)).map((row) => row.key));
  const first = section.getByTestId("composition-stage-row").first();
  check("상세: 비중이 글자(%)로 보인다", (await first.innerText()).includes(`${((tokens(generation.filter((entry) => entry.stage === stageRows[0].key)) / whole) * 100).toFixed(1)}%`), true);
  const nodeRows = await rowsOf(section.getByTestId("composition-node-row"));
  check("상세: 노드 줄의 합 = 생성 합계, 이름은 노드 키가 아닌 아이템 이름", [nodeRows.reduce((total, row) => total + Number(row.input) + Number(row.output), 0), nodeRows.some((row) => row.name.startsWith("item:"))], [whole, false]);
  check("상세: 노드 × 공정 표의 줄 수 = 노드 줄 수", await section.getByTestId("composition-matrix-row").count(), nodeRows.length);
  const routerRows = await rowsOf(section.getByTestId("composition-router-row"));
  check("상세: 라우터 판정 수 = 장부", routerRows.reduce((total, row) => total + Number(row.judged), 0), planned.usage.routes.length);
  check("상세: 라우터 토큰 = 장부의 갈래 항목 합", routerRows.reduce((total, row) => total + Number(row.tokens), 0), tokens(generation.filter((entry) => entry.router)));
  check("상세: 비교 답변 범위가 따로 보인다", Number(await section.locator('[data-testid="composition-scope-row"][data-key="compare"]').getAttribute("data-output")) > 0, true);
  check("상세: 표에는 접근 가능한 이름(caption)이 있다", await page.getByRole("table", { name: "공정별 비중" }).count(), 1);
  await page.screenshot({ path: shot("run-composition.png"), fullPage: true });

  // ── 목록 → 합산 화면 → 비교
  await page.goto(`${origin}/#runs`);
  await page.getByTestId("runs-composition-open").click();
  await page.getByTestId("composition-form").waitFor();
  check("합산: 조회 전에는 결과 없음", await page.getByTestId("composition-result").count(), 0);
  await page.getByTestId("composition-a").fill("5-1");
  check("합산: 틀린 번호는 알리고 단추를 막는다", [await page.getByRole("alert").count(), await page.getByRole("button", { name: "구성 보기" }).isDisabled()], [1, true]);
  await page.getByTestId("composition-a").fill(`${runs.plain}, ${runs.small}, 999999`);
  await page.getByRole("button", { name: "구성 보기" }).click();
  await page.getByTestId("composition-result").waitFor();
  const one = await api(origin, `/runs/composition?a=${runs.plain},${runs.small},999999`);
  check("합산: 실행 수와 없는 번호", [Number(await page.getByTestId("composition-runs-A").getAttribute("data-count")), (await page.getByTestId("composition-missing").innerText()).includes("999999")], [2, true]);
  check("합산: 공정 줄 = API", (await rowsOf(page.getByTestId("composition-stage-row"))).map((row) => [row.key, Number(row.input), Number(row.output)]), one.a.composition.stages.map((row) => [row.key, row.input, row.output]));
  check("합산: 노드 종류의 이름", (await rowsOf(page.getByTestId("composition-node-row"))).some((row) => row.name === "단일 증강"), true);
  check("합산: 주소에 조건이 남는다", decodeURIComponent(new URL(page.url()).hash).startsWith(`#runs/composition/${runs.plain}`), true);
  await page.screenshot({ path: shot("combined.png"), fullPage: true });

  await page.getByTestId("composition-b").fill(String(runs.planned));
  await page.getByRole("button", { name: "구성 보기" }).click();
  await page.getByTestId("composition-compare").waitFor();
  const two = await api(origin, `/runs/composition?a=${runs.plain},${runs.small},999999&b=${runs.planned}`);
  const perRun = (side, key) => {
    const row = side.composition.stages.find((entry) => entry.key === key);
    return row ? Math.round((row.input + row.output) / side.composition.runs) : 0;
  };
  const compared = await rowsOf(page.getByTestId("compare-stage-row"));
  check("비교: 실행당 토큰과 차이(B − A)", compared.map((row) => [row.key, Number(row.a), Number(row.b), Number(row.delta)]), compared.map((row) => [row.key, perRun(two.a, row.key), perRun(two.b, row.key), perRun(two.b, row.key) - perRun(two.a, row.key)]));
  check("비교: 두 쪽의 공정이 모두 있다", compared.map((row) => row.key).sort(), [...new Set([...two.a.composition.stages, ...two.b.composition.stages].map((row) => row.key))].sort());
  await page.screenshot({ path: shot("compare.png"), fullPage: true });
  await page.reload();
  await page.getByTestId("composition-compare").waitFor();
  check("비교: 새로고침해도 같은 조건", await page.getByTestId("composition-b").inputValue(), String(runs.planned));

  // ── 요약의 예산 한도에 입력 한도가 보인다
  await page.goto(`${origin}/#runs/${runs.planned}`);
  await page.getByTestId("run-budget").waitFor();
  await page.getByTestId("run-budget-detail").locator("> summary").click();
  check("요약: 입력 한도 7,340", (await page.getByTestId("run-budget").innerText()).includes("7,340"), true);
  check("격리 인스턴스: 브라우저 오류 없음", errors.splice(0), []);

  // ── 배포 서버(읽기만): 실제 모델 실행의 합산, 판정 기록 전의 실행은 라우터 표가 비어도 열린다.
  const old = await api(deployed, "/runs/composition?a=351-354");
  await page.goto(`${deployed}/#runs/composition/351-354`);
  await page.getByTestId("composition-result").waitFor();
  check("배포 서버: 공정 줄 = API", (await rowsOf(page.getByTestId("composition-stage-row"))).map((row) => [row.key, Number(row.input) + Number(row.output)]), old.a.composition.stages.map((row) => [row.key, row.input + row.output]));
  check("배포 서버: 판정 기록 전의 실행은 라우터 표가 없다", await page.getByTestId("composition-routers").count(), 0);
  await page.screenshot({ path: shot("deployed-combined.png"), fullPage: true });
  const latest = process.env.LIVE_RUN;
  if (latest) {
    await page.goto(`${deployed}/#runs/${latest}`);
    await page.getByTestId("run-composition").locator("> summary").click();
    await page.getByTestId("composition-routers").waitFor();
    const detail = await api(deployed, `/runs/${latest}`);
    check("배포 서버 새 실행: 라우터 판정 수 = 장부", (await rowsOf(page.getByTestId("composition-router-row"))).reduce((total, row) => total + Number(row.judged), 0), detail.usage.routes.length);
    await page.screenshot({ path: shot("deployed-run.png"), fullPage: true });
  }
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
