// R4(라우터 자체 변경) 두 안과 현재 방식을 같은 질의 세트로 비교한다. 배포된 서버의 POST /router/preview 만 부르고 저장된 설정은 바꾸지 않는다
// (라우터 단계는 요청의 routers 로, 조사원 라우팅 프로필은 요청의 routingOverrides 로 이번 요청에서만 덮어쓴다).
//
//   node test/20261127/r4-compare.mjs [옵션]
//     --set <파일>          평가 세트(route-eval-set.json 형식). 기본 test/20261115/route-eval-set.json
//     --profiles <파일>     R4a 프로필 { "<조사원 이름>": { embeddingText, scope, exclude } }. 없으면 R4a 는 건너뛴다(이유를 기록).
//     --write-template      지금 조사원으로 프로필 틀(test/20261127/r4-profiles.template.json)을 쓰고 끝낸다(작성자가 채운다).
//     --configs <목록>      current,r4a,r4b,r4b-recal 중 일부(쉼표). 기본 전부.
//     --recal <수>          r4b-recal 의 minScore 가산치(예시 최댓값이 점수를 끌어올리므로 재보정). 기본 0.05
//     --runs <n>            설정마다 반복 횟수(LLM 단계가 있으면 비결정적). 기본 1
//     --concurrency <n>     동시 요청 수. 기본 1
//     --compose <목록>      (--interleave 와 함께) LLM 갈래를 바꾸지 않는 안(r4b,r4b-recal)은 LLM 단계가 있는 라우터를 「[] 만 답하는」 짧은 LLM 단계로 비워
//                           임베딩 갈래만 실제로 돌리고, 최종 선택 = 그 안의 비운 적 없는 그룹 갈래 + 같은 회차 · 같은 질의 current 의 LLM 그룹 갈래와 개별 갈래.
//                           근거: 그룹 사이는 경쟁하지 않고 최종 선택은 갈래 결과를 이어 붙인 것이다(src/server/routing/index.ts selectResearchers).
//                           임베딩 no-op 을 쓰지 않는 이유: embedding_key 가 빈 조사원(코드 그룹)이면 미리보기가 DB 임베딩 캐시를 쓴다.
//     --only <세트 목록>    이 세트(예: heldout,real)의 질의만 실행 · 채점한다. r4b 예시는 그대로 전체 세트의 calibration 에서 만든다.
//     --out <폴더>          결과 폴더(시험용). 기본 test/20261127/r4-compare-results, 요약은 test/20261127/r4-compare-summary.json
//     --interleave          질의마다 고른 안들을 번갈아(질의 번호로 순서를 돌려) 부른다. 서버 부하 변동이 한 안에만 몰리지 않게 한다.
//                           결과는 회차마다 test/20261127/r4-compare-results/progress_r<회차>.json 에 수시로 저장되고, 다시 돌리면 끝난 질의는 건너뛴다.
//   ADMIN_URL 환경 변수: 기본 http://127.0.0.1:18081/api/admin
//
// 안:
//   current    지금 저장된 라우터 그대로.
//   r4a        임베딩용 글과 LLM 용 범위 · 제외 분리: 모든 라우터의 임베딩 단계 text="embedding-text", LLM 단계 scope=true, 프로필은 --profiles.
//   r4b        예시 질의를 라우팅 벡터로: 임베딩 단계 examples=true, 조사원마다 예시 = 평가 세트 calibration 중 그 조사원이 주제인 질의(최대 50).
//   r4b-recal  r4b + 임베딩 단계 minScore += --recal(점수 분포가 오르므로).
// 개별 라우터(조사원의 router)는 덮어쓰지 않는다(그 조사원은 지금 설정 그대로 판정된다).
//
// 채점(route-eval-score.mjs 와 같은 정의): topicRecall · fullRecall · extra · negClean · negEmpty · avgSelected · p50/p95(ms).
// **주 비교는 확인용(heldout · real)** 이다. calibration 은 r4b 의 예시와 같은 질의라 r4b 에 유리하다(조정용, 참고만).
// r4b 예시 배정: 라벨 조각 하나가 여러 조사원 이름에 맞으면(예: 「과학」 → 과학 원리 상식 · 환경 과학·공학) 이름이 그 조각으로 시작하는 조사원만,
// 그래도 여럿이거나 없으면 그 조각은 배정하지 않고 요약의 ambiguousExamples 에 남긴다. 주제의 조각 여럿(OR, 예: [역사·문화, 한국사])은 각자의 주인에 넣는다.
// (2026-11-27 수정 두 번: 처음엔 맞는 조사원 모두에, 첫 수정은 OR 주제를 통째로 건너뛰는 결함이 있었다.)
// 결과: test/20261127/r4-compare-results/<안>_r<회차>.json(요청 설정 · 질의별 선택 · 단계 기록), 요약 test/20261127/r4-compare-summary.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

// Node fetch 의 기본 응답 헤더 제한(300초)이 LLM 단계가 붐빌 때 요청을 끊는다(2026-11-27 실측: id 91 이 305초에 fetch failed). 저장소의 undici 로 15분으로 늘린다.
try {
  const { Agent, setGlobalDispatcher } = await import("undici");
  setGlobalDispatcher(new Agent({ headersTimeout: 900_000, bodyTimeout: 900_000 }));
} catch {
  console.error("undici 를 찾지 못해 fetch 기본 제한(300초)으로 돈다");
}

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const base = process.env.ADMIN_URL ?? "http://127.0.0.1:18081/api/admin";
const setPath = option("set", "test/20261115/route-eval-set.json");
const profilesPath = option("profiles", null);
const configNames = option("configs", "current,r4a,r4b,r4b-recal").split(",");
const recal = Number(option("recal", "0.05"));
const runs = Number(option("runs", "1"));
const concurrency = Number(option("concurrency", "1"));
const interleave = args.includes("--interleave");
const composeNames = option("compose", "").split(",").filter(Boolean);
const onlySets = option("only", "").split(",").filter(Boolean);
const noopStage = { steps: [{ type: "llm", topK: 1, parts: false, prompt: "아무 후보도 고르지 않는다. 빈 JSON 배열 [] 만 답하라.", showScores: false, allowNone: true, onError: "none" }] };
const outDir = option("out", "test/20261127/r4-compare-results");
const summaryFile = `${outDir === "test/20261127/r4-compare-results" ? "test/20261127" : outDir}/r4-compare-summary.json`;

const get = async (path) => {
  const response = await fetch(`${base}${path}`);
  if (!response.ok) throw new Error(`GET ${path}: ${response.status}`);
  return response.json();
};

const researchers = await get("/researchers");
const routers = await get("/routers");

if (args.includes("--write-template")) {
  const template = Object.fromEntries(researchers.filter((r) => r.enabled).map((r) => [r.name, { embeddingText: r.routing?.embeddingText ?? r.description, scope: r.routing?.scope ?? "", exclude: r.routing?.exclude ?? "" }]));
  writeFileSync("test/20261127/r4-profiles.template.json", JSON.stringify(template, null, 1));
  console.log(`wrote test/20261127/r4-profiles.template.json (${Object.keys(template).length} researchers)`);
} else await compare();

async function compare() {
  const allItems = JSON.parse(readFileSync(setPath, "utf8"));
  const items = onlySets.length > 0 ? allItems.filter((item) => onlySets.includes(item.set)) : allItems;
  const matches = (fragments, name) => fragments.some((fragment) => fragment !== "" && name.includes(fragment));

  // r4b 예시: calibration 질의 중 그 조사원이 주제인 것. 확인용 세트(heldout · real)는 예시에 넣지 않는다.
  const examples = new Map();
  const ambiguousExamples = [];
  // 주제(topic)는 조각의 OR 이다: 조각마다 주인을 정하고 주인 모두에 넣는다. 한 조각이 여러 이름에 맞으면 그 조각으로 시작하는 이름 하나만.
  const owner = (fragment) => {
    const all = researchers.filter((r) => fragment !== "" && r.name.includes(fragment));
    if (all.length <= 1) return all[0] ?? null;
    const leading = all.filter((r) => r.name.startsWith(fragment));
    return leading.length === 1 ? leading[0] : null;
  };
  for (const item of allItems.filter((entry) => entry.set === "calibration")) {
    for (const topic of item.topics) {
      const owners = new Set();
      for (const fragment of topic) {
        const r = owner(fragment);
        if (r) owners.add(r);
        else ambiguousExamples.push({ id: item.id, fragment });
      }
      for (const r of owners) examples.set(r.id, [...(examples.get(r.id) ?? []), item.query].slice(0, 50));
    }
  }
  const profiles = profilesPath && existsSync(profilesPath) ? JSON.parse(readFileSync(profilesPath, "utf8")) : null;

  const withSteps = (map) => routers.map((router) => ({ id: router.id, stage: { steps: router.stage.steps.map(map) } }));
  const overrides = (patch) => researchers.map((r) => ({ id: r.id, routing: { ...(r.routing ?? {}), ...patch(r) } })).filter((entry) => Object.keys(entry.routing).length > 0);
  const plans = {
    current: () => ({ routers: [], routingOverrides: [] }),
    r4a: () =>
      profiles
        ? {
            routers: withSteps((step) => (step.type === "embedding" ? { ...step, text: "embedding-text" } : step.type === "llm" ? { ...step, scope: true } : step)),
            routingOverrides: overrides((r) => {
              const profile = profiles[r.name] ?? {};
              return Object.fromEntries(["embeddingText", "scope", "exclude"].filter((key) => typeof profile[key] === "string" && profile[key].trim() !== "").map((key) => [key, profile[key]]));
            })
          }
        : { skipped: `--profiles 가 없거나 파일이 없다(${profilesPath ?? "미지정"}). --write-template 으로 틀을 만든 뒤 채워서 다시 돌린다` },
    r4b: () => ({
      routers: withSteps((step) => (step.type === "embedding" ? { ...step, examples: true } : step)),
      routingOverrides: overrides((r) => (examples.has(r.id) ? { examples: examples.get(r.id) } : {}))
    }),
    "r4b-recal": () => ({
      routers: withSteps((step) => (step.type === "embedding" ? { ...step, examples: true, minScore: Math.min(1, Number((step.minScore + recal).toFixed(4))) } : step)),
      routingOverrides: overrides((r) => (examples.has(r.id) ? { examples: examples.get(r.id) } : {}))
    })
  };

  async function runConfig(name, run, plan) {
    const results = new Array(items.length);
    let next = 0;
    const started = Date.now();
    async function worker() {
      for (;;) {
        const index = next++;
        if (index >= items.length) return;
        const item = items[index];
        const t = Date.now();
        try {
          const response = await fetch(`${base}/router/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: item.query, procedures: false, routers: plan.routers, routingOverrides: plan.routingOverrides }) });
          const body = await response.json();
          results[index] = response.ok
            ? { id: item.id, selected: body.selected, mode: body.mode, asked: body.asked.map((a) => ({ asked: a.asked, selected: a.selected, mode: a.mode, steps: a.steps, groups: a.groups })), scores: body.scores, ms: Date.now() - t }
            : { id: item.id, error: `${response.status} ${JSON.stringify(body).slice(0, 200)}`, ms: Date.now() - t };
        } catch (error) {
          results[index] = { id: item.id, error: String(error), ms: Date.now() - t };
        }
        process.stderr.write(".");
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    process.stderr.write("\n");
    return { name, run, concurrency, startedAt: new Date(started).toISOString(), elapsedMs: Date.now() - started, set: setPath, request: plan, results };
  }

  // 채점: test/20261115/route-eval-score.mjs 와 같은 정의.
  const byId = new Map(items.map((item) => [item.id, item]));
  const hit = (fragments, names) => names.some((name) => fragments.some((fragment) => name.includes(fragment)));
  const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]; };
  const round = (value, digits = 3) => (value === null ? null : Number(value.toFixed(digits)));
  function score(results, filter) {
    const rows = results.filter((result) => !result.error && filter(byId.get(result.id)));
    const positives = rows.filter((row) => byId.get(row.id).topics.length > 0);
    const negatives = rows.filter((row) => byId.get(row.id).topics.length === 0);
    const hits = (row) => byId.get(row.id).topics.filter((topic) => hit(topic, row.selected)).length;
    const extraCount = (row) => { const item = byId.get(row.id); const ok = [...item.topics.flat(), ...item.allowed]; return row.selected.filter((name) => !ok.some((fragment) => name.includes(fragment))).length; };
    return {
      n: rows.length, errors: results.filter((result) => result.error && filter(byId.get(result.id))).length, positives: positives.length, negatives: negatives.length,
      topicRecall: round(positives.reduce((sum, row) => sum + hits(row) / byId.get(row.id).topics.length, 0) / (positives.length || 1)),
      fullRecall: round(positives.filter((row) => hits(row) === byId.get(row.id).topics.length).length / (positives.length || 1)),
      extra: round(positives.reduce((sum, row) => sum + extraCount(row), 0) / (positives.length || 1), 2),
      negClean: negatives.length === 0 ? null : round(negatives.filter((row) => extraCount(row) === 0).length / negatives.length),
      negEmpty: negatives.length === 0 ? null : round(negatives.filter((row) => row.selected.length === 0).length / negatives.length),
      avgSelected: round(rows.reduce((sum, row) => sum + row.selected.length, 0) / (rows.length || 1), 2),
      p50: percentile(rows.map((row) => row.ms), 0.5), p95: percentile(rows.map((row) => row.ms), 0.95)
    };
  }
  const sets = { verify: (item) => item.set !== "calibration", heldout: (item) => item.set === "heldout", real: (item) => item.set === "real", calibration: (item) => item.set === "calibration", all: () => true };

  mkdirSync(outDir, { recursive: true });
  const summary = { base, set: setPath, only: onlySets, profiles: profilesPath, recal, runs, concurrency, interleave, ambiguousExamples, examples: Object.fromEntries([...examples].map(([id, list]) => [researchers.find((r) => r.id === id)?.name ?? id, list.length])), configs: [] };
  if (interleave) return interleaved(summary);
  for (const name of configNames) {
    const plan = plans[name]?.();
    if (!plan) throw new Error(`unknown config ${name}`);
    if (plan.skipped) {
      summary.configs.push({ name, skipped: plan.skipped });
      console.log(`${name}: skipped — ${plan.skipped}`);
      continue;
    }
    for (let run = 1; run <= runs; run += 1) {
      const data = await runConfig(name, run, plan);
      const file = `${outDir}/${name}_r${run}.json`;
      writeFileSync(file, JSON.stringify(data, null, 1));
      const metrics = Object.fromEntries(Object.entries(sets).map(([setName, filter]) => [setName, score(data.results, filter)]));
      summary.configs.push({ name, run, file, elapsedMs: data.elapsedMs, metrics });
      const v = metrics.verify;
      console.log(`${name} r${run}: verify n=${v.n} err=${v.errors} topicRecall=${v.topicRecall} fullRecall=${v.fullRecall} extra=${v.extra} negClean=${v.negClean} negEmpty=${v.negEmpty} avgSelected=${v.avgSelected} p50=${v.p50}ms -> ${file}`);
    }
  }
  writeFileSync(summaryFile, JSON.stringify(summary, null, 1));
  console.log(`summary -> ${summaryFile}`);

  async function preview(item, plan) {
    const t = Date.now();
    try {
      const response = await fetch(`${base}/router/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: item.query, procedures: false, routers: plan.routers, routingOverrides: plan.routingOverrides }) });
      const body = await response.json();
      return response.ok
        ? { id: item.id, selected: body.selected, mode: body.mode, asked: body.asked.map((a) => ({ asked: a.asked, selected: a.selected, mode: a.mode, steps: a.steps, groups: a.groups, individual: a.individual })), scores: body.scores, ms: Date.now() - t, at: new Date(t).toISOString() }
        : { id: item.id, error: `${response.status} ${JSON.stringify(body).slice(0, 200)}`, ms: Date.now() - t, at: new Date(t).toISOString() };
    } catch (error) {
      return { id: item.id, error: String(error), ms: Date.now() - t, at: new Date(t).toISOString() };
    }
  }

  // 교대 실행: 회차마다 질의를 워커가 나눠 갖고, 질의 하나에서 고른 안들을 (질의 번호만큼 돌린 순서로) 차례로 부른다.
  async function interleaved(summary) {
    const active = configNames.map((name) => ({ name, plan: plans[name]?.() }));
    for (const entry of active) if (!entry.plan) throw new Error(`unknown config ${entry.name}`);
    for (const entry of active.filter((e) => e.plan.skipped)) { summary.configs.push({ name: entry.name, skipped: entry.plan.skipped }); console.log(`${entry.name}: skipped — ${entry.plan.skipped}`); }
    const live = active.filter((e) => !e.plan.skipped);
    if (composeNames.length > 0 && !live.some((e) => e.name === "current")) throw new Error("--compose needs current in --configs");
    const blanked = routers.filter((router) => router.stage.steps.some((step) => step.type === "llm")).map((router) => router.id);
    for (const entry of live.filter((e) => composeNames.includes(e.name))) {
      entry.plan = { ...entry.plan, routers: [...entry.plan.routers.filter((r) => !blanked.includes(r.id)), ...blanked.map((id) => ({ id, stage: noopStage }))] };
      entry.composed = { blankedRouters: blanked, from: "current" };
    }
    const blankedGroupIds = new Set((await get("/researcher-groups")).filter((g) => blanked.includes(g.routerId)).map((g) => g.id));
    const compose = (own, base) => {
      if (!own || own.error || !base || base.error) return { ...(own ?? {}), error: own?.error ?? `compose: current ${base?.error ?? "없음"}` };
      const ownKept = own.asked.flatMap((a) => (a.groups ?? []).filter((g) => !blankedGroupIds.has(g.groupId)).flatMap((g) => g.selected));
      const fromBase = base.asked.flatMap((a) => [...(a.groups ?? []).filter((g) => blankedGroupIds.has(g.groupId)).flatMap((g) => g.selected), ...(a.individual ?? []).filter((i) => i.selected).map((i) => i.researcher)]);
      return { ...own, ownSelected: own.selected, selected: [...new Set([...ownKept, ...fromBase])], composedFrom: "current" };
    };
    for (let run = 1; run <= runs; run += 1) {
      const progressFile = `${outDir}/progress_r${run}.json`;
      const progress = existsSync(progressFile) ? JSON.parse(readFileSync(progressFile, "utf8")) : { run, startedAt: new Date().toISOString(), results: {} };
      for (const entry of live) progress.results[entry.name] ??= {};
      const save = () => writeFileSync(progressFile, JSON.stringify(progress));
      const todo = items.map((item, index) => ({ item, index })).filter(({ item }) => live.some((e) => !progress.results[e.name][item.id] || progress.results[e.name][item.id].error));
      let next = 0;
      let done = 0;
      const started = Date.now();
      async function worker() {
        for (;;) {
          const job = todo[next++];
          if (!job) return;
          const order = live.map((_e, k) => live[(k + job.index) % live.length]);
          for (const entry of order) {
            const previous = progress.results[entry.name][job.item.id];
            if (previous && !previous.error) continue;
            progress.results[entry.name][job.item.id] = await preview(job.item, entry.plan);
          }
          done += 1;
          save();
          if (done % 10 === 0 || done === todo.length) process.stderr.write(`r${run} ${done}/${todo.length} (${Math.round((Date.now() - started) / 1000)}s)
`);
        }
      }
      await Promise.all(Array.from({ length: concurrency }, worker));
      progress.finishedAt = new Date().toISOString();
      save();
      for (const entry of live) {
        const results = items.map((item) => (entry.composed ? compose(progress.results[entry.name][item.id], progress.results.current[item.id]) : progress.results[entry.name][item.id]));
        const data = { name: entry.name, run, concurrency, interleave: true, composed: entry.composed ?? null, startedAt: progress.startedAt, finishedAt: progress.finishedAt, set: setPath, request: entry.plan, results };
        const file = `${outDir}/${entry.name}_r${run}.json`;
        writeFileSync(file, JSON.stringify(data, null, 1));
        const metrics = Object.fromEntries(Object.entries(sets).map(([setName, filter]) => [setName, score(results, filter)]));
        summary.configs.push({ name: entry.name, run, file, metrics });
        const v = metrics.verify;
        console.log(`${entry.name} r${run}: verify n=${v.n} err=${v.errors} topicRecall=${v.topicRecall} fullRecall=${v.fullRecall} extra=${v.extra} negClean=${v.negClean} negEmpty=${v.negEmpty} avgSelected=${v.avgSelected} p50=${v.p50}ms -> ${file}`);
      }
    }
    writeFileSync(summaryFile, JSON.stringify(summary, null, 1));
    console.log(`summary -> ${summaryFile}`);
  }
}
