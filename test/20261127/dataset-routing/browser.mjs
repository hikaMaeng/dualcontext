// 헤드리스 브라우저 검증(데이터셋 · 라우팅 작성 지원 배포본). 운영 인스턴스: 만드는 것은 zz-verify- 로 시작하고 id 를 ./verify/state.json 에 더한다.
// 사용: HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261127/dataset-routing/browser.mjs <origin>
// 전제: api-e2e.mjs md · run 단계를 먼저 돌려 state.md.researcherId · state.runId 가 있다(실행 로그 라벨은 이 검증이 만든 실행에만 단다).
// 허깅페이스 토큰은 가짜 문자열을 저장 · 확인 · 삭제한다. 원래 토큰이 있으면 그 절은 건너뛴다(덮어쓰지 않는다).
// 결과: ./verify/browser.json 과 ./verify/shots/*.png.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const [origin = "http://127.0.0.1:18081"] = process.argv.slice(2);
const root = process.env.HEADLESS_BROWSER_PLAYWRIGHT_ROOT;
const require = createRequire(`${root}/package.json`);
const { chromium } = require(root);
// 출력 폴더: VERIFY_OUT(이 파일 기준 상대 경로, 기본 verify/). 최종 판 재검증은 verify/final/.
const out = new URL(`./${process.env.VERIFY_OUT ?? "verify"}/`, import.meta.url);
const shots = new URL("shots/", out);
mkdirSync(shots, { recursive: true });
const shot = (name) => fileURLToPath(new URL(`${name}.png`, shots));
const stateFile = fileURLToPath(new URL("state.json", out));
const state = JSON.parse(readFileSync(stateFile, "utf8"));
const remember = (kind, id) => {
  if (id !== undefined && id !== null && !state[kind].includes(id)) state[kind].push(id);
  writeFileSync(stateFile, JSON.stringify(state, null, 2));
};
const fixture = (name) => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url));
const api = async (path, init) => {
  const response = await fetch(`${origin}/api/admin${path}`, init);
  const text = await response.text();
  try {
    return { status: response.status, json: JSON.parse(text) };
  } catch {
    return { status: response.status, json: text };
  }
};

const FAKE_TOKEN = `hf_zzverifyFAKE${Date.now().toString(36)}TOKEN000000`;
const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === undefined ? "" : JSON.stringify(detail).slice(0, 300)}`);
};
// 리소스 키 모양: 점으로 이은 소문자 + 끝이 label · text · message · button · status · alert · heading 등(assets/i18n/*.json 의 키).
const keyPattern = /\b[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+\.(?:label|text|message|button|status|alert|heading|toggle|link|badge)\b/g;
const exposedKeys = async (page) => [...new Set(((await page.locator("body").innerText()).match(keyPattern) ?? []))];

const startedAt = new Date().toISOString();
const browser = await chromium.launch(process.env.HEADLESS_BROWSER_EXECUTABLE ? { executablePath: process.env.HEADLESS_BROWSER_EXECUTABLE } : {});
const errors = [];
const tokenLeaks = [];
const responses = [];
const keys = {};
// BROWSER_SECTIONS=settings,dataset,routing,label,r4 (기본 전부). routing 은 dataset 이 만든 조사원을 쓴다.
const sections = (process.env.BROWSER_SECTIONS ?? "settings,dataset,routing,label,r4").split(",");
const sectionOf = { "설정": "settings", "데이터셋 카드": "dataset", "라우팅 카드": "routing", "실행 로그 라벨": "label", "R4 옵션": "r4" };
const step = async (name, fn) => {
  if (!sections.includes(sectionOf[name])) return;
  try {
    await fn();
  } catch (error) {
    check(`${name}: 예외 없이 끝난다`, false, String(error).slice(0, 600));
  }
};

try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1100 }, locale: "ko-KR" });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${String(error)}`));
  page.on("console", (message) => message.type() === "error" && errors.push(`console: ${message.text()} @ ${page.url()}`));
  page.on("response", async (response) => {
    if (!response.url().includes("/api/admin")) return;
    // 화면에서 올린 업로드 id 도 정리 대상으로 남긴다.
    if (response.url().includes("/dataset-uploads") && response.request().method() === "PUT") response.json().then((j) => j?.uploadId && remember("uploads", j.uploadId)).catch(() => undefined);
    let text = "";
    try {
      text = await response.text();
    } catch {
      return;
    }
    responses.push({ url: response.url(), method: response.request().method(), status: response.status() });
    if (text.includes(FAKE_TOKEN) || text.includes(FAKE_TOKEN.slice(0, 18))) tokenLeaks.push({ url: response.url(), status: response.status() });
  });

  // 1. 설정 탭 · #aiserver 이동 · 허깅페이스 토큰
  await step("설정", async () => {
    await page.goto(`${origin}/#aiserver`);
    await page.getByRole("tab", { name: "AI 서버" }).waitFor();
    check("#aiserver → #settings/ai-server", page.url().endsWith("#settings/ai-server"), page.url());
    check("AI 서버 탭 선택됨", (await page.getByRole("tab", { name: "AI 서버" }).getAttribute("aria-selected")) === "true");
    keys.settingsAi = await exposedKeys(page);
    await page.screenshot({ path: shot("01-settings-ai-server"), fullPage: true });
    await page.getByRole("tab", { name: "허깅페이스" }).click();
    await page.getByTestId("hf-token-state").waitFor();
    check("허깅페이스 탭 주소", page.url().endsWith("#settings/huggingface"), page.url());
    const had = await page.getByTestId("hf-token-state").getAttribute("data-has-token");
    keys.settingsHf = await exposedKeys(page);
    await page.screenshot({ path: shot("02-settings-huggingface"), fullPage: true });
    if (had === "true") {
      check("원래 토큰이 있어 토큰 절을 건너뛴다", true, { had });
      return;
    }
    await page.getByTestId("hf-token").fill(FAKE_TOKEN);
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await page.locator('[data-testid="hf-token-state"][data-has-token="true"]').waitFor();
    check("가짜 토큰 저장 → 저장됨 표시", true);
    check("저장 뒤 입력란이 비어 있다", (await page.getByTestId("hf-token").inputValue()) === "");
    const view = await api("/settings/huggingface");
    check("GET /settings/huggingface 에 토큰 값 없음", view.json.hasToken === true && !JSON.stringify(view.json).includes("hf_"), view.json);
    await page.getByRole("button", { name: "연결 확인" }).click();
    const verdict = page.getByTestId("hf-verify-result").locator("[data-verify]");
    await verdict.waitFor({ timeout: 30_000 });
    const verifyKind = await verdict.getAttribute("data-verify");
    check("연결 확인: 가짜 토큰은 실패로 표시", verifyKind !== "ok", { verifyKind, text: await verdict.innerText() });
    await page.screenshot({ path: shot("03-settings-hf-verify"), fullPage: true });
    await page.reload();
    await page.locator('[data-testid="hf-token-state"][data-has-token="true"]').waitFor();
    check("새로 읽어도 입력란에 토큰 없음", (await page.getByTestId("hf-token").inputValue()) === "");
    await page.getByRole("button", { name: "토큰 지우기" }).click();
    await page.locator('[data-testid="hf-token-state"][data-has-token="false"]').waitFor();
    check("토큰 지우기 → 없음 표시", true);
    const after = await api("/settings/huggingface");
    check("지운 뒤 API hasToken=false", after.json.hasToken === false, after.json);
  });

  // 2. 데이터셋 카드 5단계(MD · CSV 업로드 → 미리보기 → 청킹 → 임베딩 측정 → 만들기 → 진행률 → 시험 검색) · 조사원 저장
  let researcherId = null;
  await step("데이터셋 카드", async () => {
    await page.goto(`${origin}/#researchers/new`);
    const form = page.getByRole("form", { name: "새 조사원" });
    await form.waitFor();
    await form.getByLabel("이름", { exact: true }).fill("zz-verify-ui 오르테가");
    await form.getByLabel("설명", { exact: true }).fill("가상의 오르테가 궤도 정비소 운영 지침(UI 검증). 도킹 절차, 냉각수 교체 주기, 비상 감압 대응, 공구 반출 규정을 묻는 질의를 맡는다.");
    await form.getByLabel("라우팅 키워드(쉼표로 구분)").fill("오르테가, 정비소, 냉각수");
    await form.getByRole("button", { name: "새 데이터셋" }).click();
    const data = page.getByRole("region", { name: "데이터" });
    await data.getByRole("tab", { name: "업로드" }).waitFor();
    await data.getByLabel("올릴 파일 고르기").setInputFiles([fixture("zz-verify-ortega.md"), fixture("zz-verify-ortega.csv")]);
    const files = data.getByRole("list", { name: "올린 파일" });
    await files.getByText("zz-verify-ortega.csv").waitFor({ timeout: 30_000 });
    await files.getByText("zz-verify-ortega.md").waitFor({ timeout: 30_000 });
    check("업로드 목록에 MD · CSV", true, await files.innerText());
    await page.getByTestId("dataset-source-preview").waitFor();
    await page.waitForResponse((r) => r.url().endsWith("/datasets/preview") && r.status() === 200, { timeout: 20_000 }).catch(() => null);
    await page.waitForTimeout(800);
    const previewText = await page.getByTestId("dataset-source-preview").innerText();
    check("미리보기에 표본이 보인다", previewText.includes("zz-verify-ortega"), previewText.slice(0, 300));
    await page.screenshot({ path: shot("04-dataset-upload-preview"), fullPage: true });
    // CSV 가 섞이면 표 형태 매핑이 나올 수 있다: 매핑 카드 내용 기록
    keys.mapping = (await page.getByRole("region", { name: "필드 매핑" }).innerText()).slice(0, 400);

    const chunk = page.getByRole("region", { name: "청킹" });
    await chunk.getByLabel("방식").selectOption({ label: "마크다운(제목 먼저)" });
    await chunk.getByLabel("최대 토큰").fill("128");
    await chunk.getByLabel("겹침 토큰").fill("16");
    await page.getByTestId("dataset-chunking-result").waitFor();
    await page.waitForResponse((r) => r.url().endsWith("/datasets/preview") && r.status() === 200, { timeout: 20_000 }).catch(() => null);
    await page.waitForTimeout(800);
    const chunkText = await page.getByTestId("dataset-chunking-result").innerText();
    check("청킹 결과(청크 수 · 토큰 분포) 표시", (await page.getByTestId("dataset-token-distribution").count()) > 0 && (await page.getByTestId("dataset-chunk-samples").count()) > 0, chunkText.slice(0, 300));
    check("내장 토크나이저 근사치 표시", (await page.getByTestId("dataset-tokenizer-approximate").count()) > 0);
    await page.screenshot({ path: shot("05-dataset-chunking"), fullPage: true });

    const emb = page.getByRole("region", { name: "임베딩" });
    await emb.getByRole("combobox", { name: "임베딩 모델" }).fill("embeddinggemma2:mp");
    await emb.getByRole("button", { name: "차원 측정" }).click();
    await page.getByTestId("dataset-embedding-dimensions").getByText("768").waitFor({ timeout: 30_000 });
    check("차원 측정 768", true, await page.getByTestId("dataset-embedding-dimensions").innerText());
    const mrl = page.getByTestId("dataset-embedding-mrl");
    const mrlOptions = await mrl.locator("option").allInnerTexts();
    await mrl.selectOption({ label: mrlOptions.find((o) => o.includes("256")) ?? mrlOptions[1] });
    check("MRL 옵션 제시", mrlOptions.length > 1, mrlOptions);
    await page.screenshot({ path: shot("06-dataset-embedding"), fullPage: true });

    const make = page.getByRole("region", { name: "만들기" });
    await make.getByLabel("데이터셋 이름").fill("zz-verify-ui-ds");
    check("예상 청크 수 표시", (await page.getByTestId("dataset-estimated-chunks").count()) > 0, (await page.getByTestId("dataset-estimated-chunks").innerText().catch(() => "")).slice(0, 80));
    const created = page.waitForResponse((r) => r.url().endsWith("/api/admin/datasets") && r.request().method() === "POST");
    await make.getByRole("button", { name: "저장하고 만들기" }).click();
    const createdJson = await (await created).json();
    remember("datasets", createdJson.id);
    check("데이터셋 저장(화면)", Number.isInteger(createdJson.id), { id: createdJson.id, name: createdJson.name });
    const status = page.getByTestId("dataset-build-status");
    await status.waitFor({ timeout: 30_000 });
    await page.screenshot({ path: shot("07-dataset-build-progress"), fullPage: true });
    check("진행률 막대(progressbar) 표시", (await page.getByRole("progressbar", { name: "적재 진행률" }).count()) > 0, await status.innerText());
    await page.getByRole("status").filter({ hasText: "완료 · 100%" }).first().waitFor({ timeout: 300_000 });
    check("적재 완료 100%", true);
    const search = page.getByRole("search", { name: "시험 검색" });
    await search.getByLabel("질의").fill("냉각수는 몇 운용시간마다 교체해?");
    await search.getByRole("button", { name: "검색" }).click();
    await page.getByTestId("dataset-search-hits").getByText("412 운용시간").first().waitFor({ timeout: 30_000 });
    const scores = await page.getByTestId("dataset-search-score").allInnerTexts();
    check("시험 검색: 412 청크와 점수 표시", scores.length > 0, scores.slice(0, 3));
    await page.screenshot({ path: shot("08-dataset-test-search"), fullPage: true });
    keys.dataset = await exposedKeys(page);

    const selected = await page.getByTestId("dataset-select").inputValue().catch(() => null);
    check("새 데이터셋이 조사원에 선택됨", String(selected) === String(createdJson.id), { selected, id: createdJson.id });
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/admin/researchers") && r.request().method() === "POST");
    await form.getByRole("button", { name: "저장", exact: true }).last().click();
    const savedResponse = await saved;
    const savedJson = await savedResponse.json();
    researcherId = savedJson.id ?? null;
    remember("researchers", researcherId);
    check("조사원 저장(화면) 201", savedResponse.status() === 201 && savedJson.config?.datasetId === createdJson.id, { status: savedResponse.status(), id: researcherId, config: savedJson.config });
    await page.waitForURL(`**/#researchers/${researcherId}`, { timeout: 15_000 });
    check("저장 뒤 조사원 뷰로 이동", page.url().endsWith(`#researchers/${researcherId}`), page.url());
    const inUse = await page.getByTestId("dataset-in-use").innerText().catch(() => "");
    check("참조 중 데이터셋은 삭제 막힘 · 참조 조사원 이름 표시", inUse.includes("zz-verify-ui 오르테가") && (await page.getByRole("button", { name: "데이터셋 삭제" }).isDisabled()), inUse);
    await page.screenshot({ path: shot("09-researcher-saved"), fullPage: true });
  });

  // 3. 라우팅 카드: 질의 → 임베딩 깔때기 → 점검(LLM 1회 반복) → 개선 제안
  await step("라우팅 카드", async () => {
    // dataset 절을 건너뛰고 다시 돌릴 때: BROWSER_RESEARCHER_ID 로 이미 저장한 zz-verify 조사원을 연다.
    if (!researcherId && process.env.BROWSER_RESEARCHER_ID) {
      researcherId = Number(process.env.BROWSER_RESEARCHER_ID);
      await page.goto(`${origin}/#researchers/${researcherId}`);
      await page.getByTestId("researcher-routing-card").waitFor();
    }
    if (!researcherId) throw new Error("no researcher saved");
    const rowHash = () => execFileSync("docker", ["exec", "dualcontext", "psql", "-U", "postgres", "-d", "dualcontext", "-At", "-c", `select md5(r::text) from researchers r where id = ${researcherId}`], { encoding: "utf8" }).trim();
    const allHash = () => execFileSync("docker", ["exec", "dualcontext", "psql", "-U", "postgres", "-d", "dualcontext", "-At", "-c", "select md5(string_agg(r::text, '|' order by id)) from researchers r"], { encoding: "utf8" }).trim();
    const before = { row: rowHash(), all: allHash() };
    const embeddingChecks = [];
    const onEmbedding = async (response) => {
      if (response.url().endsWith("/authoring/embedding-check") && response.status() === 200) embeddingChecks.push(await response.json().catch(() => null));
    };
    page.on("response", onEmbedding);
    const card = page.getByTestId("researcher-routing-card");
    await card.scrollIntoViewIfNeeded();
    const queries = card.getByRole("region", { name: "점검 질의" });
    const add = async (text, expect) => {
      // 새 질의 입력은 「새 질의」 · 「기대」, 목록 항목은 「질의 n」 · 「기대 n」이라 이름이 겹치지 않는다(관찰 5 수정 뒤).
      await queries.getByLabel("새 질의", { exact: true }).fill(text);
      await queries.getByLabel("기대", { exact: true }).selectOption({ label: expect });
      const posted = page.waitForResponse((r) => r.url().endsWith("/routing-queries") && r.request().method() === "POST", { timeout: 15_000 }).catch(() => null);
      await queries.getByRole("button", { name: "질의 추가" }).click();
      const response = await posted;
      if (response) remember("queries", (await response.json()).id);
    };
    await add("오르테가 정비소 도킹 포트 3번은 무슨 용도로 써?", "골라야 함");
    await add("파이썬 리스트를 역순으로 정렬하는 방법", "고르지 말아야 함");
    check("점검 질의 2개 표시", (await card.getByTestId("routing-query").count()) === 2, await card.getByTestId("routing-queries-summary").innerText().catch(() => ""));
    const live = card.getByRole("region", { name: "임베딩 단계(자동)" });
    await live.getByRole("table", { name: "질의별 깔때기" }).getByRole("row").nth(2).waitFor({ timeout: 60_000 });
    const funnel = await live.innerText();
    check("임베딩 깔때기(점수 · 순위 · 기준값) 표시", /\d\.\d{2,}/.test(funnel), funnel.slice(0, 500));
    await live.screenshot({ path: shot("10-routing-funnel") });
    const lint = await card.getByRole("region", { name: "정적 검사" }).innerText();
    check("정적 검사 결과 표시", lint.length > 0, lint.slice(0, 200));

    const checkRegion = card.getByRole("region", { name: "점검(LLM · 수집)" });
    await checkRegion.getByRole("button", { name: "예상 호출 수" }).click();
    await card.getByTestId("routing-check-estimate-result").waitFor({ timeout: 30_000 });
    const estimate = await card.getByTestId("routing-check-estimate-result").innerText();
    check("예상 호출 수 표시 · 그 뒤 점검 시작 가능", await checkRegion.getByRole("button", { name: "점검 시작" }).isEnabled(), estimate);
    const startedCheck = page.waitForResponse((r) => r.url().endsWith("/authoring/checks") && r.request().method() === "POST");
    await checkRegion.getByRole("button", { name: "점검 시작" }).click();
    const checkJson = await (await startedCheck).json();
    remember("checks", checkJson.id);
    await card.getByRole("region", { name: "개선" }).getByRole("button", { name: "개선 제안 받기" }).and(page.locator(":enabled")).waitFor({ timeout: 900_000 });
    const result = await checkRegion.innerText();
    check("점검 완료 · 결과 표 표시", true, result.slice(0, 600));
    await checkRegion.screenshot({ path: shot("11-routing-check") });
    const improve = card.getByRole("region", { name: "개선" });
    await improve.getByRole("button", { name: "개선 제안 받기" }).click();
    await Promise.race([card.getByTestId("routing-improvement").first().waitFor({ timeout: 600_000 }), card.getByTestId("routing-improve-empty").waitFor({ timeout: 600_000 })]);
    const improvement = await improve.innerText();
    check("개선 제안(또는 제안 없음) 표시", improvement.length > 0, improvement.slice(0, 500));
    await improve.screenshot({ path: shot("12-routing-improve") });
    // R2: 설명 · 키워드 제안과 생성 질의의 근거(받아들이지 않는다)
    const suggested = page.waitForResponse((r) => r.url().endsWith("/authoring/suggest") && r.request().method() === "POST", { timeout: 600_000 });
    await card.getByTestId("routing-draft-suggest-button").click();
    const suggestJson = await (await suggested).json().catch(() => null);
    const suggestions = suggestJson?.drafts ?? []; // SuggestResponse = { drafts, improvements }
    const noEvidence = suggestions.filter((s) => !(s.evidence?.length > 0));
    check("R2: 설명 · 키워드 제안마다 근거가 있다", suggestions.length > 0 && noEvidence.length === 0, { count: suggestions.length, noEvidence: noEvidence.length, sample: JSON.stringify(suggestions[0] ?? suggestJson).slice(0, 500) });
    await card.getByRole("region", { name: "초안" }).screenshot({ path: shot("12b-routing-draft-suggest") });
    await card.getByTestId("routing-generate-positive").fill("2");
    await card.getByTestId("routing-generate-neighbor").fill("1");
    const generated = page.waitForResponse((r) => r.url().endsWith("/authoring/queries/generate") && r.request().method() === "POST", { timeout: 600_000 });
    await card.getByTestId("routing-generate-button").click();
    const generateJson = await (await generated).json().catch(() => null);
    const items = generateJson?.queries ?? []; // GenerateQueriesResponse = { queries }
    const bare = items.filter((q) => !(q.source?.evidence?.length > 0 || q.evidence?.length > 0));
    check("R2: 생성 질의마다 근거가 있다", items.length > 0 && bare.length === 0, { count: items.length, bare: bare.length, sample: JSON.stringify(items[0] ?? generateJson).slice(0, 500) });
    await card.getByTestId("routing-generate").screenshot({ path: shot("12c-routing-generated") });
    if (await card.getByTestId("routing-generate-discard").count()) await card.getByTestId("routing-generate-discard").click();
    keys.routing = await exposedKeys(page);
    await page.screenshot({ path: shot("13-routing-card-full"), fullPage: true });
    page.off("response", onEmbedding);
    const after = { row: rowHash(), all: allHash() };
    check("R1: 카드 사용 전후 조사원 행(설명 · 키워드 · 임베딩 캐시) 불변", before.row === after.row, { before, after });
    check("R1: 카드 사용 전후 전체 조사원 행 불변", before.all === after.all, { before: before.all, after: after.all });
    // 임베딩 단계 점수와 같은 질의의 실제 라우팅(POST /router/preview) 점수 비교
    const last = embeddingChecks.filter(Boolean).at(-1);
    const positive = "오르테가 정비소 도킹 포트 3번은 무슨 용도로 써?";
    const preview = await api("/router/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: positive }) });
    const actual = (preview.json.scores ?? []).find((s) => s.name === "zz-verify-ui 오르테가");
    const flat = JSON.stringify(last ?? {});
    const draftScore = actual ? flat.includes(String(actual.score)) : false;
    check("R1: 임베딩 단계 점수 = 실제 라우팅 점수(같은 질의)", draftScore, { actual, embeddingCheckSample: flat.slice(0, 600) });
    state.routingCheckRaw = last ?? null;
    writeFileSync(stateFile, JSON.stringify(state, null, 2));
  });

  // 4. 실행 로그 라벨(이 검증이 만든 실행에만)
  await step("실행 로그 라벨", async () => {
    if (!state.runId || !state.md?.researcherId) throw new Error("run phase not done");
    await page.goto(`${origin}/#runs/${state.runId}`);
    const labels = page.getByRole("region", { name: "라우팅 라벨" });
    await labels.waitFor({ timeout: 30_000 });
    const item = labels.getByRole("listitem").filter({ hasText: "zz-verify-오르테가 정비소" });
    const posted = page.waitForResponse((r) => r.url().endsWith("/routing-queries/from-run") && r.request().method() === "POST", { timeout: 15_000 });
    await item.getByRole("button", { name: "골랐어야 함" }).click();
    const response = await posted;
    const body = await response.json();
    if (body?.id) remember("queries", body.id);
    const listed = await api(`/routing-queries?researcherId=${state.md.researcherId}`);
    const items = Array.isArray(listed.json) ? listed.json : (listed.json.items ?? []);
    check("로그 라벨이 그 조사원의 질의 세트에 들어간다", response.status() < 300 && items.some((q) => q.researcherId === state.md.researcherId && String(q.text).includes("냉각수")), { status: response.status(), body, count: items.length });
    keys.runs = await exposedKeys(page);
    await labels.screenshot({ path: shot("14-run-routing-label") });
  });

  // 5. 라우터 단계 R4 옵션(열어 보기만, 저장하지 않는다)
  await step("R4 옵션", async () => {
    await page.goto(`${origin}/#router`);
    const r4 = page.locator('details[data-testid$="-r4"]');
    await r4.first().waitFor({ timeout: 20_000 });
    const actives = await r4.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-active")));
    check("R4 옵션이 단계마다 있고 기본 꺼짐", actives.length > 0 && actives.every((v) => v === "false"), actives);
    await r4.first().locator("summary").click();
    const text = await r4.first().innerText();
    check("R4 옵션 내용(임베딩 글 · 예시 질의)", text.includes("예시") || text.includes("임베딩"), text.slice(0, 300));
    keys.router = await exposedKeys(page);
    await r4.first().screenshot({ path: shot("15-router-r4") });
  });
} finally {
  await browser.close();
}

let logLeak = null;
try {
  const logs = execFileSync("docker", ["logs", "--since", startedAt, "dualcontext"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 });
  logLeak = logs.includes(FAKE_TOKEN.slice(0, 18));
} catch (error) {
  logLeak = `logs unavailable: ${String(error).slice(0, 100)}`;
}
check("어떤 관리 API 응답에도 가짜 토큰이 없다", tokenLeaks.length === 0, { responses: responses.length, leaks: tokenLeaks });
check("컨테이너 로그에 가짜 토큰이 없다", logLeak === false, logLeak);
const allKeys = Object.fromEntries(Object.entries(keys).filter(([, v]) => Array.isArray(v)));
check("번역 키 노출 없음", Object.values(allKeys).every((v) => v.length === 0), allKeys);
check("브라우저 콘솔 · 페이지 오류 없음", errors.length === 0, errors);
const record = { origin, startedAt, finishedAt: new Date().toISOString(), checks, errors, mapping: keys.mapping, responsesSeen: responses.length };
writeFileSync(fileURLToPath(new URL(`browser-${sections.join("-")}.json`, out)), JSON.stringify({ sections, ...record }, null, 2));
console.log(`browser checks=${checks.length} failed=${checks.filter((c) => !c.ok).length}`);
void existsSync;
