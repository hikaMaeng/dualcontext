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
// 결과: test/20261127/r4-compare-results/<안>_r<회차>.json(요청 설정 · 질의별 선택 · 단계 기록), 요약 test/20261127/r4-compare-summary.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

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
const outDir = "test/20261127/r4-compare-results";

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
  const items = JSON.parse(readFileSync(setPath, "utf8"));
  const matches = (fragments, name) => fragments.some((fragment) => fragment !== "" && name.includes(fragment));

  // r4b 예시: calibration 질의 중 그 조사원이 주제인 것. 확인용 세트(heldout · real)는 예시에 넣지 않는다.
  const examples = new Map();
  for (const item of items.filter((entry) => entry.set === "calibration")) {
    for (const r of researchers) if (item.topics.some((topic) => matches(topic, r.name))) examples.set(r.id, [...(examples.get(r.id) ?? []), item.query].slice(0, 50));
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
  const summary = { base, set: setPath, profiles: profilesPath, recal, runs, concurrency, examples: Object.fromEntries([...examples].map(([id, list]) => [researchers.find((r) => r.id === id)?.name ?? id, list.length])), configs: [] };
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
  writeFileSync("test/20261127/r4-compare-summary.json", JSON.stringify(summary, null, 1));
  console.log("summary -> test/20261127/r4-compare-summary.json");
}
