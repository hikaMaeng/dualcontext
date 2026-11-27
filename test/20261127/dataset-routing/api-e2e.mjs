// 데이터셋 · 라우팅 작성 지원 배포본 종단 검증(API). 운영 인스턴스에서 돌리므로 만드는 것은 이름이 zz-verify- 로 시작하고
// 만든 id 는 ./verify/state.json 에 남겨 cleanup 단계가 그것만 지운다. 기존 조사원 · 라우터 · 설정 · 실행 로그는 건드리지 않는다.
// 사용: node test/20261127/dataset-routing/api-e2e.mjs <origin> <phase>
//   phase = counts | md | run | folder | hf | cleanup
//   folder 단계는 빌드 중 `docker restart dualcontext` 를 한다(실행 중 run 이 0 일 때만).
// 환경: DATASET_FOLDER(폴더 출처 경로, 볼륨 기준), DATASET_FOLDER_HOLD(처음 빌드에서 뺐다가 다시 넣을 파일, 폴더 기준 상대 경로),
//       HF_REPO / HF_CONFIG / HF_SPLIT / HF_ROWS / HF_TITLE / HF_BODY.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const [origin = "http://127.0.0.1:18081", phase = "counts"] = process.argv.slice(2);
const admin = `${origin}/api/admin`;
const here = new URL("./", import.meta.url);
// 출력 폴더: VERIFY_OUT(이 파일 기준 상대 경로, 기본 verify/). 최종 판 재검증은 verify/final/.
const out = new URL(`./${process.env.VERIFY_OUT ?? "verify"}/`, import.meta.url);
mkdirSync(out, { recursive: true });
const stateFile = fileURLToPath(new URL("state.json", out));
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : { datasets: [], researchers: [], uploads: [], runs: [], queries: [], findings: [], checks: [] };
const saveState = () => writeFileSync(stateFile, JSON.stringify(state, null, 2));
const remember = (kind, id) => {
  if (id !== undefined && id !== null && !state[kind].includes(id)) state[kind].push(id);
  saveState();
};

const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === undefined ? "" : JSON.stringify(detail).slice(0, 400)}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path, { method = "GET", body, raw, type } = {}) {
  const response = await fetch(`${admin}${path}`, {
    method,
    headers: raw !== undefined ? { "content-type": type ?? "application/octet-stream" } : body !== undefined ? { "content-type": "application/json" } : {},
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let json = null;
  try {
    json = text === "" ? null : JSON.parse(text);
  } catch {
    json = { text };
  }
  return { status: response.status, json, text };
}

function psql(sql) {
  return execFileSync("docker", ["exec", "dualcontext", "psql", "-U", "postgres", "-d", "dualcontext", "-At", "-F", "\t", "-c", sql], { encoding: "utf8" }).trim();
}

const counts = () => {
  const rows = psql(
    "select 'researchers', count(*) from researchers union all select 'datasets', count(*) from datasets union all select 'procedures', count(*) from procedures union all select 'routers', count(*) from routers union all select 'augment_runs', count(*) from augment_runs union all select 'dataset_builds', count(*) from dataset_builds union all select 'routing_queries', count(*) from routing_queries union all select 'routing_checks', count(*) from routing_checks union all select 'routing_findings', count(*) from routing_findings union all select 'writers', count(*) from writers union all select 'researcher_groups', count(*) from researcher_groups"
  );
  return Object.fromEntries(rows.split("\n").map((line) => line.split("\t")).map(([k, v]) => [k, Number(v)]));
};

const chunking = (method, maxTokens, overlapTokens) => ({ method, maxTokens, overlapTokens, minTokens: 0, headingPrefix: true, stripFrontMatter: true, tokenizer: { kind: "builtin" } });

async function embeddingSettings() {
  const probe = await api("/datasets/probe", { method: "POST", body: { model: "embeddinggemma2:mp" } });
  check("임베딩 차원 측정(실제 임베딩 서버)", probe.status === 200 && probe.json.dimensions > 0, probe.json);
  return { model: probe.json.model, dimensions: probe.json.dimensions, mrlDimensions: 256, documentPrefix: "", queryPrefix: "", inputLimit: null };
}

async function waitBuild(datasetId, buildId, { timeoutMs = 3_600_000, onTick } = {}) {
  const started = Date.now();
  let build = null;
  for (;;) {
    const got = await api(`/datasets/${datasetId}/builds/${buildId}`).catch(() => null);
    if (got && got.status === 200) {
      build = got.json;
      if (onTick && (await onTick(build))) return build;
      if (["ready", "failed", "cancelled"].includes(build.status)) return build;
    }
    if (Date.now() - started > timeoutMs) return build;
    await sleep(1500);
  }
}

/** 빌드 테이블의 청크 토큰 수를 DB 값과 호스트의 tokenizer 패키지(같은 Qwen3.5 BPE)로 다시 센 값 둘 다로 본다. */
function tokenAudit(table, maxTokens) {
  const db = psql(`select count(*), max(token_count), sum(case when token_count > ${maxTokens} then 1 else 0 end), count(distinct (doc_id, chunk_index)) from "${table}"`).split("\t").map(Number);
  const require = createRequire(new URL("../../../package.json", import.meta.url));
  const tokenizerUrl = new URL("../../../packages/tokenizer/dist/index.js", import.meta.url);
  return import(tokenizerUrl.href).then(({ loadCounter }) => {
    const counter = loadCounter();
    const json = execFileSync("docker", ["exec", "dualcontext", "psql", "-U", "postgres", "-d", "dualcontext", "-At", "-c", `select coalesce(json_agg(body), '[]') from "${table}"`], { encoding: "utf8", maxBuffer: 1 << 30 });
    const bodies = JSON.parse(json);
    let max = 0;
    let over = 0;
    for (const body of bodies) {
      const n = counter.count(body);
      if (n > max) max = n;
      if (n > maxTokens) over += 1;
    }
    void require;
    return { rows: db[0], dbMaxTokenCount: db[1], dbOver: db[2], distinctDocChunk: db[3], recountRows: bodies.length, recountMaxBody: max, recountOver: over, maxTokens };
  });
}

async function phaseCounts() {
  const c = counts();
  const running = psql("select count(*) from augment_runs where status not in ('ok','error','cancelled')");
  const openBuilds = psql("select count(*) from dataset_builds where status not in ('ready','failed','cancelled')");
  const hf = await api("/settings/huggingface");
  return { counts: c, runningRuns: Number(running), openBuilds: Number(openBuilds), hfSettings: hf.json, at: new Date().toISOString() };
}

async function phaseMd() {
  const fixture = readFileSync(new URL("fixtures/zz-verify-ortega.md", here));
  const upload = await api("/dataset-uploads?name=zz-verify-ortega.md", { method: "PUT", raw: fixture, type: "text/markdown" });
  check("MD 업로드 201/200", upload.status < 300 && upload.json.uploadId, upload.json);
  remember("uploads", upload.json.uploadId);
  const uploadId = upload.json.uploadId;
  const chunk = chunking("markdown", 128, 16);
  const preview = await api("/datasets/preview", { method: "POST", body: { source: { kind: "upload", uploadId, files: [] }, chunking: chunk, embedding: { documentPrefix: "", inputLimit: null, model: "embeddinggemma2:mp" } } });
  const p = preview.json;
  check("미리보기: 문서 1개 · 청크 표본", preview.status === 200 && p.documents?.length === 1, { status: preview.status, keys: Object.keys(p ?? {}), chunkSamples: p?.chunks?.length ?? p?.chunking?.samples?.length });
  const embedding = await embeddingSettings();
  const created = await api("/datasets", {
    method: "POST",
    body: { name: "zz-verify-md", description: "zz-verify 오르테가 정비소 MD", source: { kind: "upload", uploadId, files: ["zz-verify-ortega.md"] }, mapping: null, chunking: chunk, embedding }
  });
  check("데이터셋 저장 201", created.status === 201, { status: created.status, id: created.json?.id, error: created.json?.error });
  remember("datasets", created.json.id);
  const datasetId = created.json.id;
  const started = await api(`/datasets/${datasetId}/builds`, { method: "POST", body: {} });
  check("빌드 접수 202", started.status === 202, started.json);
  const build = await waitBuild(datasetId, started.json.id, { timeoutMs: 600_000 });
  check("MD 빌드 ready", build?.status === "ready", build);
  const dataset = (await api(`/datasets/${datasetId}`)).json;
  const table = psql(`select table_name from dataset_builds where id = ${build.id}`);
  const audit = await tokenAudit(table, chunk.maxTokens);
  check("모든 청크 ≤ 최대 토큰(DB token_count)", audit.dbOver === 0 && audit.dbMaxTokenCount <= chunk.maxTokens, audit);
  check("모든 청크 본문 ≤ 최대 토큰(호스트 tokenizer 재계산)", audit.recountOver === 0, audit);
  check("(doc_id, chunk_index) 중복 없음", audit.distinctDocChunk === audit.rows, audit);
  const search = await api(`/datasets/${datasetId}/search`, { method: "POST", body: { query: "냉각수는 몇 운용시간마다 교체해?", topK: 3 } });
  const hits = search.json?.hits ?? search.json?.items ?? [];
  check("시험 검색: 냉각수 청크가 1위", search.status === 200 && hits.length > 0 && String(hits[0].body ?? hits[0].text).includes("412 운용시간"), { status: search.status, top: hits.slice(0, 3).map((h) => ({ score: h.score, title: h.title, body: String(h.body ?? h.text).slice(0, 80) })), meta: { ...search.json, hits: undefined } });
  const researcher = await api("/researchers", {
    method: "POST",
    body: {
      name: "zz-verify-오르테가 정비소",
      description: "가상의 오르테가 궤도 정비소(ZZV-ORTEGA) 운영 지침. 도킹 절차, 냉각수 교체 주기, 비상 감압 대응, 공구 반출, 우주복 점검, 식량 보급 규정을 묻는 질의를 맡는다.",
      keywords: ["오르테가", "궤도 정비소", "냉각수", "도킹", "ZZV-ORTEGA"],
      enabled: true,
      type: "pgvector",
      config: { datasetId, topK: 3 },
      procedureIds: []
    }
  });
  check("데이터셋 조사원 저장", researcher.status === 201 || researcher.status === 200, { status: researcher.status, id: researcher.json?.id, error: researcher.json?.error });
  remember("researchers", researcher.json?.id);
  state.md = { uploadId, datasetId, buildId: build.id, table, researcherId: researcher.json?.id, dimensions: dataset.embedding?.dimensions };
  saveState();
  const preview2 = await api("/router/preview", { method: "POST", body: { query: "오르테가 정비소에서 냉각수는 몇 시간마다 교체해?" } });
  return { upload: upload.json, preview: { status: preview.status, warnings: p?.warnings, estimate: p?.estimate ?? p?.estimatedChunks, chunkSample: (p?.chunks ?? []).slice(0, 2) }, dataset, build, audit, search: search.json, researcher: researcher.json, routerPreview: { status: preview2.status, body: preview2.json } };
}

/** 실제 실행 1회(내부 listener, light). 실행 로그에 남으므로 cleanup 이 지운다. */
async function phaseRun() {
  const query = "오르테가 궤도 정비소에서 1차 냉각 루프의 냉각수는 몇 운용시간마다 교체해야 해?";
  const before = Number(psql("select coalesce(max(id),0) from augment_runs"));
  const started = Date.now();
  const raw = execFileSync(
    "docker",
    ["exec", "dualcontext", "curl", "-sS", "-N", "-m", "900", "-X", "POST", "http://127.0.0.1:18082/internal/augment", "-H", "content-type: application/json", "-d", JSON.stringify({ query, effort: "light" })],
    { encoding: "utf8", maxBuffer: 1 << 28 }
  );
  const ms = Date.now() - started;
  const lines = raw.trim().split("\n").map((line) => JSON.parse(line));
  const result = lines.find((line) => line.type === "result");
  const runIds = psql(`select id from augment_runs where id > ${before} order by id`).split("\n").filter(Boolean).map(Number);
  runIds.forEach((id) => remember("runs", id));
  const runId = runIds.at(-1);
  const run = runId ? (await api(`/runs/${runId}`)).json : null;
  const text = JSON.stringify(run);
  const selected = text.includes(`"zz-verify-오르테가 정비소"`) || text.includes(`"researcherId":${state.md.researcherId}`);
  check("실제 실행이 끝난다", result && !result.isError, { ms, isError: result?.isError, runId });
  check("실행이 zz-verify 조사원을 고른다", selected, { runId });
  check("실행 자료에 해당 청크(412 운용시간)가 들어 있다", text.includes("412 운용시간"), { runId });
  check("응답 글에 412 가 있다", String(result?.text ?? "").includes("412"), String(result?.text ?? "").slice(0, 300));
  state.runId = runId;
  saveState();
  return { query, ms, result, runId, progress: lines.filter((line) => line.type === "progress").map((line) => line.message) };
}

async function phaseFolder() {
  const path = process.env.DATASET_FOLDER;
  const hold = process.env.DATASET_FOLDER_HOLD;
  if (!path || !hold) throw new Error("DATASET_FOLDER and DATASET_FOLDER_HOLD are required");
  const embedding = await embeddingSettings();
  const chunk = chunking("markdown", 512, 64);
  const source = (withHold) => ({ kind: "folder", path, include: ["**/*.md"], exclude: ["**/node_modules/**", "**/.git/**", ...(withHold ? [] : [hold])] });
  const preview = await api("/datasets/preview", { method: "POST", body: { source: source(false), chunking: chunk, limit: 5 } });
  check("폴더 미리보기", preview.status === 200, { status: preview.status, totalFiles: preview.json?.totalFiles, error: preview.json?.error });
  const created = await api("/datasets", { method: "POST", body: { name: "zz-verify-folder", description: "zz-verify 폴더 출처", source: source(false), mapping: null, chunking: chunk, embedding } });
  check("폴더 데이터셋 저장", created.status === 201, { status: created.status, error: created.json?.error });
  remember("datasets", created.json.id);
  const datasetId = created.json.id;

  // 재시작 전제: 실행 중 run 0, 다른 열린 빌드 0.
  const running = Number(psql("select count(*) from augment_runs where status not in ('ok','error','cancelled')"));
  const otherBuilds = Number(psql(`select count(*) from dataset_builds where dataset_id <> ${datasetId} and status not in ('ready','failed','cancelled')`));
  check("재시작 전: 실행 중 run 0 · 다른 열린 빌드 0", running === 0 && otherBuilds === 0, { running, otherBuilds });

  const started = await api(`/datasets/${datasetId}/builds`, { method: "POST", body: {} });
  const buildId = started.json.id;
  let atRestart = null;
  let restart = null;
  if (running === 0 && otherBuilds === 0) {
    atRestart = await waitBuild(datasetId, buildId, { timeoutMs: 1_800_000, onTick: (b) => b.status === "embedding" && (b.vectorsStored ?? b.counts?.vectorsStored ?? 0) >= Number(process.env.FOLDER_RESTART_VECTORS ?? 500) });
    const stillRunning = Number(psql("select count(*) from augment_runs where status not in ('ok','error','cancelled')"));
    if (stillRunning === 0 && !["ready", "failed", "cancelled"].includes(atRestart.status)) {
      const t0 = Date.now();
      execFileSync("docker", ["restart", "dualcontext"], { encoding: "utf8" });
      for (let i = 0; i < 120; i += 1) {
        const ok = await fetch(`${origin}/health`).then((r) => r.ok).catch(() => false);
        if (ok) break;
        await sleep(1000);
      }
      restart = { ms: Date.now() - t0, afterRestart: (await api(`/datasets/${datasetId}/builds/${buildId}`)).json };
    }
  }
  // 20MB 대 폴더는 실제 임베딩 서버에서 1시간을 넘는다(2026-11-27 실측 1시간 18분): 상한을 넉넉히 둔다.
  const first = await waitBuild(datasetId, buildId, { timeoutMs: 4 * 3_600_000 });
  check("폴더 빌드 ready(재시작 뒤 같은 빌드가 이어서 완료)", first?.status === "ready" && first.id === buildId && restart !== null, { status: first?.status, restartMs: restart?.ms, beforeRestart: atRestart, afterRestart: restart?.afterRestart, final: first });
  const table = psql(`select table_name from dataset_builds where id = ${buildId}`);
  const audit = await tokenAudit(table, chunk.maxTokens);
  check("폴더: (doc_id, chunk_index) 중복 없음(재개가 두 번 넣지 않음)", audit.distinctDocChunk === audit.rows, audit);
  check("폴더: 모든 청크 ≤ 최대 토큰", audit.dbOver === 0 && audit.recountOver === 0, audit);
  // 큰 파일은 부분(`경로#n`)으로 나뉘므로 파일 수는 # 앞 경로로 센다.
  const docs = Number(psql(`select count(distinct regexp_replace(doc_id, '#.*$', '')) from "${table}"`));
  check("폴더: 파일 1,000개 이상 적재", docs >= 1000, { filesInTable: docs, documentsRead: first.documentsRead ?? first.counts?.documentsRead });

  // 다시 동기화 1: 바뀐 것 없음 → 모든 벡터 복사.
  const resync1 = await api(`/datasets/${datasetId}/builds`, { method: "POST", body: { resync: true } });
  const second = await waitBuild(datasetId, resync1.json.id, { timeoutMs: 4 * 3_600_000 });
  check("동기화(변경 없음): 새 빌드이고 모든 벡터를 복사", second?.id !== buildId && second?.status === "ready" && second.counts?.vectorsCopied === second.counts?.chunksMade, second?.counts);
  // 다시 동기화 2: 처음 뺀 파일 하나를 출처에 다시 넣는다(사용자 파일은 고치지 않는다) → 그 파일의 청크만 새로 임베딩.
  const updated = await api(`/datasets/${datasetId}`, { method: "PUT", body: { name: "zz-verify-folder", description: "zz-verify 폴더 출처", source: source(true), mapping: null, chunking: chunk, embedding } });
  check("폴더 데이터셋 출처 수정", updated.status === 200, { status: updated.status, error: updated.json?.error });
  const resync2 = await api(`/datasets/${datasetId}/builds`, { method: "POST", body: { resync: true } });
  const third = await waitBuild(datasetId, resync2.json.id, { timeoutMs: 4 * 3_600_000 });
  const table3 = psql(`select table_name from dataset_builds where id = ${third.id}`);
  const holdChunks = Number(psql(`select count(*) from "${table3}" where doc_id = '${hold.replace(/'/g, "''")}'`));
  check("동기화(파일 하나 추가): 새로 임베딩한 수 = 그 파일의 청크 수", third?.status === "ready" && third.counts.chunksMade - third.counts.vectorsCopied === holdChunks, { counts: third?.counts, holdChunks });
  state.folder = { datasetId, builds: [buildId, second?.id, third?.id], tables: [table, table3] };
  saveState();
  return { path, hold, preview: { totalFiles: preview.json?.totalFiles }, first, restart, atRestart, audit, docs, second, third, holdChunks };
}

async function phaseHf() {
  const repo = process.env.HF_REPO ?? "fka/awesome-chatgpt-prompts";
  const config = process.env.HF_CONFIG ?? "default";
  const split = process.env.HF_SPLIT ?? "train";
  const maxRows = Number(process.env.HF_ROWS ?? 30);
  const hfState = await api("/settings/huggingface");
  check("HF 토큰 없음(공개 적재는 토큰 없이)", hfState.json?.hasToken === false, hfState.json);
  const splits = await api(`/hf/splits?dataset=${encodeURIComponent(repo)}`);
  check("HF 분할 조회", splits.status === 200, { status: splits.status, body: JSON.stringify(splits.json).slice(0, 300) });
  const mapping = { title: process.env.HF_TITLE ?? "{act}", body: process.env.HF_BODY ?? "{prompt}", embedText: "", sourceId: "" };
  const source = { kind: "huggingface", repo, config, split, maxRows };
  const preview = await api("/datasets/preview", { method: "POST", body: { source, mapping, chunking: chunking("none", 512, 0), limit: 5 } });
  check("HF 미리보기", preview.status === 200, { status: preview.status, columns: preview.json?.columns, error: preview.json?.error, suggested: preview.json?.suggestedMapping });
  const embedding = await embeddingSettings();
  const finalMapping = preview.json?.suggestedMapping && !process.env.HF_TITLE ? { ...preview.json.suggestedMapping, ...mapping } : mapping;
  const created = await api("/datasets", { method: "POST", body: { name: "zz-verify-hf", description: `zz-verify ${repo}`, source, mapping: finalMapping, chunking: chunking("recursive", 256, 32), embedding } });
  check("HF 데이터셋 저장", created.status === 201, { status: created.status, error: created.json?.error });
  remember("datasets", created.json.id);
  const datasetId = created.json.id;
  const started = await api(`/datasets/${datasetId}/builds`, { method: "POST", body: {} });
  const build = await waitBuild(datasetId, started.json.id, { timeoutMs: 900_000 });
  const revision = psql(`select revision from dataset_builds where id = ${build.id}`);
  check("HF 공개 데이터셋 빌드 ready", build?.status === "ready", build);
  check("HF revision(commit sha) 기록", /[0-9a-f]{40}/.test(revision), revision);
  const table = psql(`select table_name from dataset_builds where id = ${build.id}`);
  const rows = Number(psql(`select count(distinct doc_id) from "${table}"`));
  check("행 상한 이하로 적재", rows > 0 && rows <= maxRows, { rows, maxRows });
  state.hf = { datasetId, buildId: build.id, table };
  saveState();
  return { repo, config, split, maxRows, splits: splits.json, preview: { columns: preview.json?.columns, suggestedMapping: preview.json?.suggestedMapping, info: preview.json?.info }, build, revision: JSON.parse(revision), rows };
}

async function phaseCleanup() {
  const log = [];
  for (const id of state.runs) {
    const r = await api(`/runs/${id}`, { method: "DELETE" });
    log.push({ kind: "run", id, status: r.status });
  }
  for (const id of state.queries) log.push({ kind: "query", id, status: (await api(`/routing-queries/${id}`, { method: "DELETE" })).status });
  for (const id of state.findings) log.push({ kind: "finding", id, status: (await api(`/routing-findings/${id}`, { method: "DELETE" })).status });
  // 조사원에 걸린 점검 질의 · 점검 기록 · 분석 기록(화면에서 만든 것 포함)
  for (const id of state.researchers) {
    const queries = await api(`/routing-queries?researcherId=${id}`);
    for (const q of (Array.isArray(queries.json) ? queries.json : queries.json?.items ?? []).filter((q) => q.researcherId === id)) log.push({ kind: "query", id: q.id, status: (await api(`/routing-queries/${q.id}`, { method: "DELETE" })).status });
    const findings = await api(`/routing-findings?targetKind=researcher&targetId=${id}`);
    for (const f of (Array.isArray(findings.json) ? findings.json : findings.json?.items ?? []).filter((f) => f.target?.id === id || f.targetId === id)) log.push({ kind: "finding", id: f.id, status: (await api(`/routing-findings/${f.id}`, { method: "DELETE" })).status });
  }
  const checkRows = psql(`select id from routing_checks where id = any(array[${[0, ...state.checks].join(",")}]::bigint[]) or researcher_id = any(array[${[0, ...state.researchers.filter(Number.isInteger)].join(",")}]::bigint[])`).split("\n").filter(Boolean);
  if (checkRows.length > 0) log.push({ kind: "routing_checks", ids: checkRows, deleted: psql(`delete from routing_checks where id in (${checkRows.join(",")}) returning id`).split("\n").filter(Boolean).length });
  for (const id of state.researchers) log.push({ kind: "researcher", id, status: (await api(`/researchers/${id}`, { method: "DELETE" })).status });
  for (const id of state.datasets) log.push({ kind: "dataset", id, status: (await api(`/datasets/${id}`, { method: "DELETE" })).status });
  for (const id of state.uploads) {
    // 2f480de 부터 업로드 삭제 API 가 있다(DELETE /dataset-uploads/:uploadId).
    log.push({ kind: "upload-delete", id, status: (await api(`/dataset-uploads/${id}`, { method: "DELETE" })).status });
    log.push({ kind: "upload", id, exists: execFileSync("docker", ["exec", "dualcontext", "sh", "-c", `test -e "$DUALCONTEXT_DATA_DIR/datasets/uploads/${id}" && echo yes || echo no`], { encoding: "utf8" }).trim() });
  }
  const leftovers = {
    datasets: psql("select count(*) from datasets where name like 'zz-verify-%'"),
    researchers: psql("select count(*) from researchers where name like 'zz-verify-%'"),
    buildTables: psql(`select string_agg(tablename, ',') from pg_tables where tablename ~ '^ds_u(${[0, ...state.datasets].join("|")})_b'`)
  };
  return { log, leftovers };
}

/** 큰 폴더의 미리보기 · 빌드 시작 준비(fetching) 시간만 잰다. 빌드는 첫 벡터가 저장되면 취소한다(전체 적재는 하지 않는다). */
async function phaseFolderPrep() {
  const path = process.env.DATASET_FOLDER;
  if (!path) throw new Error("DATASET_FOLDER is required");
  const source = { kind: "folder", path, include: ["**/*.md"], exclude: ["**/node_modules/**", "**/.git/**"] };
  const chunk = chunking("markdown", 512, 64);
  let t = Date.now();
  const preview = await api("/datasets/preview", { method: "POST", body: { source, chunking: chunk, limit: 5 } });
  const previewMs = Date.now() - t;
  check("큰 폴더 미리보기 200", preview.status === 200, { previewMs, totalFiles: preview.json?.totalFiles, estimatedChunks: preview.json?.estimatedChunks, warnings: preview.json?.warnings });
  const embedding = await embeddingSettings();
  const created = await api("/datasets", { method: "POST", body: { name: "zz-verify-folder-prep", description: "zz-verify 시작 준비 시간", source, mapping: null, chunking: chunk, embedding } });
  remember("datasets", created.json.id);
  const datasetId = created.json.id;
  t = Date.now();
  const started = await api(`/datasets/${datasetId}/builds`, { method: "POST", body: {} });
  const marks = {};
  const last = await waitBuild(datasetId, started.json.id, {
    timeoutMs: 1_800_000,
    onTick: (b) => {
      if (!marks[b.status]) marks[b.status] = Date.now() - t;
      return (b.counts?.vectorsStored ?? 0) > 0;
    }
  });
  const firstVectorMs = Date.now() - t;
  const cancel = await api(`/datasets/${datasetId}/builds/${started.json.id}/cancel`, { method: "POST" });
  check("시작 준비 뒤 첫 벡터 · 취소", (last?.counts?.vectorsStored ?? 0) > 0 && cancel.status === 202, { marks, firstVectorMs, expected: last?.expectedDocuments, cancel: cancel.json?.status });
  return { previewMs, preview: { totalFiles: preview.json?.totalFiles, estimatedChunks: preview.json?.estimatedChunks, files: preview.json?.files?.length, warnings: preview.json?.warnings }, marks, firstVectorMs, last, cancel: cancel.json };
}

const phases = { "folder-prep": phaseFolderPrep, counts: phaseCounts, md: phaseMd, run: phaseRun, folder: phaseFolder, hf: phaseHf, cleanup: phaseCleanup };
if (!phases[phase]) throw new Error(`unknown phase ${phase}`);
const startedAt = new Date().toISOString();
const result = await phases[phase]();
const record = { phase, origin, startedAt, finishedAt: new Date().toISOString(), checks, result };
writeFileSync(fileURLToPath(new URL(`api-${phase}.json`, out)), JSON.stringify(record, null, 2));
console.log(`phase=${phase} checks=${checks.length} failed=${checks.filter((c) => !c.ok).length}`);
void pathToFileURL;
