// r4-compare.mjs 의 결과(<안>_r<회차>.json)를 다시 읽어 보고서용 수치를 낸다. 서버를 부르지 않는다.
//   node test/20261127/r4-compare-analyze.mjs [--dir test/20261127/r4-compare-results] [--set test/20261115/route-eval-set.json]
// 출력: <dir>/analysis.json 과 표준 출력 요약.
//   metrics          안 · 회차 · 세트별 지표(r4-compare.mjs score 와 같은 정의, 같은 코드를 옮김)
//   agreement        같은 안의 회차 간 질의별 최종 선택이 같은 비율(LLM 변동)
//   laneDiff         안끼리(같은 회차) 갈래별로 선택이 달라진 질의 수: 전역(임베딩) 갈래 · 코드(LLM) 갈래 · 개별(웹 검색) 갈래
//   latency          안 · 회차별 전체 ms 와 갈래별 단계 ms 의 p50/p95. 합성 안의 전체 ms 는 LLM 갈래를 비운 요청의 시간이라 current 와 비교하지 않는다(전역 갈래 ms 만 비교)
//   changed          확인용 세트에서 current r1 대비 최종 선택이 달라진 질의 목록(id · 기대 · 선택)
//   paired           확인용 세트에서 current r1 대비 완전 적중을 얻은/잃은 질의 id, 불필요 선택이 준/는 질의 수
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const dir = option("dir", "test/20261127/r4-compare-results");
const items = JSON.parse(readFileSync(option("set", "test/20261115/route-eval-set.json"), "utf8"));
const byId = new Map(items.map((item) => [item.id, item]));

const files = readdirSync(dir).filter((f) => /^[a-z0-9-]+_r\d+\.json$/.test(f) && !f.startsWith("progress"));
const data = files.map((f) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8")));

const hit = (fragments, names) => names.some((name) => fragments.some((fragment) => name.includes(fragment)));
const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]; };
const round = (value, digits = 3) => (value === null ? null : Number(value.toFixed(digits)));
function score(results, filter, pick = (row) => row.selected) {
  const rows = results.filter((result) => !result.error && filter(byId.get(result.id)));
  const positives = rows.filter((row) => byId.get(row.id).topics.length > 0);
  const negatives = rows.filter((row) => byId.get(row.id).topics.length === 0);
  const hits = (row) => byId.get(row.id).topics.filter((topic) => hit(topic, pick(row))).length;
  const extraCount = (row) => { const item = byId.get(row.id); const ok = [...item.topics.flat(), ...item.allowed]; return pick(row).filter((name) => !ok.some((fragment) => name.includes(fragment))).length; };
  return {
    n: rows.length, errors: results.filter((result) => result.error && filter(byId.get(result.id))).length, positives: positives.length, negatives: negatives.length,
    topicRecall: round(positives.reduce((sum, row) => sum + hits(row) / byId.get(row.id).topics.length, 0) / (positives.length || 1)),
    fullRecall: round(positives.filter((row) => hits(row) === byId.get(row.id).topics.length).length / (positives.length || 1)),
    fullHits: positives.filter((row) => hits(row) === byId.get(row.id).topics.length).length,
    extra: round(positives.reduce((sum, row) => sum + extraCount(row), 0) / (positives.length || 1), 2),
    negClean: negatives.length === 0 ? null : round(negatives.filter((row) => extraCount(row) === 0).length / negatives.length),
    negCleanCount: negatives.filter((row) => extraCount(row) === 0).length,
    negEmpty: negatives.length === 0 ? null : round(negatives.filter((row) => pick(row).length === 0).length / negatives.length),
    avgSelected: round(rows.reduce((sum, row) => sum + pick(row).length, 0) / (rows.length || 1), 2),
    p50: percentile(rows.map((row) => row.ms), 0.5), p95: percentile(rows.map((row) => row.ms), 0.95)
  };
}
const sets = { verify: (item) => item.set !== "calibration", heldout: (item) => item.set === "heldout", real: (item) => item.set === "real", calibration: (item) => item.set === "calibration", all: () => true };

// 갈래별 선택: asked 가 하나(분해 없음)라는 전제. 여럿이면 합친다.
const lane = (row, kind) => {
  if (row.error) return null;
  const names = new Set();
  for (const a of row.asked) {
    if (kind === "global") for (const g of a.groups ?? []) if (g.groupId === 1) g.selected.forEach((n) => names.add(n));
    if (kind === "code") for (const g of a.groups ?? []) if (g.groupId === 2) g.selected.forEach((n) => names.add(n));
    if (kind === "individual") for (const i of a.individual ?? []) if (i.selected) names.add(i.researcher);
  }
  return [...names].sort().join("|");
};
const laneMs = (row, kind) => {
  if (row.error) return null;
  let ms = 0;
  for (const a of row.asked) {
    if (kind === "global") for (const g of a.groups ?? []) if (g.groupId === 1) ms += g.steps.reduce((s, x) => s + x.ms, 0);
    if (kind === "code") for (const g of a.groups ?? []) if (g.groupId === 2) ms += g.steps.reduce((s, x) => s + x.ms, 0);
    if (kind === "individual") for (const i of a.individual ?? []) ms += i.steps.reduce((s, x) => s + x.ms, 0);
  }
  return ms;
};

const key = (d) => `${d.name}_r${d.run}`;
const runsOf = new Map();
for (const d of data) runsOf.set(d.name, [...(runsOf.get(d.name) ?? []), d].sort((a, b) => a.run - b.run));

const metrics = Object.fromEntries(data.map((d) => [key(d), Object.fromEntries(Object.entries(sets).map(([s, f]) => [s, score(d.results, f)]))]));
// 전역(임베딩) 갈래만으로 채점: LLM 갈래의 변동을 뺀, R4 임베딩 옵션의 결정적 효과.
const globalOnly = Object.fromEntries(data.map((d) => [key(d), Object.fromEntries(Object.entries(sets).map(([s, f]) => [s, score(d.results, f, (row) => (lane(row, "global") || "").split("|").filter(Boolean))]))]));

const sameSel = (a, b) => [...a.selected].sort().join("|") === [...b.selected].sort().join("|");
const agreement = {};
for (const [name, list] of runsOf) {
  if (list.length < 2) continue;
  const [a, b] = list;
  const pairs = a.results.map((r, i) => [r, b.results[i]]).filter(([x, y]) => !x.error && !y.error);
  agreement[name] = { pairs: pairs.length, same: pairs.filter(([x, y]) => sameSel(x, y)).length, sameCode: pairs.filter(([x, y]) => lane(x, "code") === lane(y, "code")).length, sameIndividual: pairs.filter(([x, y]) => lane(x, "individual") === lane(y, "individual")).length, sameGlobal: pairs.filter(([x, y]) => lane(x, "global") === lane(y, "global")).length };
}

const laneDiff = {};
const base = runsOf.get("current") ?? [];
for (const [name, list] of runsOf) {
  if (name === "current") continue;
  for (const d of list) {
    const ref = base.find((b) => b.run === d.run);
    if (!ref) continue;
    const pairs = d.results.map((r, i) => [ref.results[i], r]).filter(([x, y]) => !x.error && !y.error);
    // 합성 안(composed)은 LLM 갈래를 current 에서 가져오므로 code · individual 비교는 의미가 없다(null).
    laneDiff[key(d)] = { vs: key(ref), pairs: pairs.length, global: pairs.filter(([x, y]) => lane(x, "global") !== lane(y, "global")).length, code: d.composed ? null : pairs.filter(([x, y]) => lane(x, "code") !== lane(y, "code")).length, individual: d.composed ? null : pairs.filter(([x, y]) => lane(x, "individual") !== lane(y, "individual")).length, final: pairs.filter(([x, y]) => !sameSel(x, y)).length };
  }
}

const latency = Object.fromEntries(data.map((d) => {
  const ok = d.results.filter((r) => !r.error);
  const stat = (values) => ({ p50: percentile(values, 0.5), p95: percentile(values, 0.95), max: values.length ? Math.max(...values) : null });
  return [key(d), { total: stat(ok.map((r) => r.ms)), global: stat(ok.map((r) => laneMs(r, "global"))), code: stat(ok.map((r) => laneMs(r, "code"))), individual: stat(ok.map((r) => laneMs(r, "individual"))), errors: d.results.filter((r) => r.error).length }];
}));

const changed = {};
const ref1 = base.find((b) => b.run === 1);
for (const d of data) {
  if (!ref1 || d === ref1) continue;
  changed[key(d)] = d.results
    .map((r, i) => [ref1.results[i], r])
    .filter(([x, y]) => !x.error && !y.error && byId.get(y.id).set !== "calibration" && !sameSel(x, y))
    .map(([x, y]) => ({ id: y.id, set: byId.get(y.id).set, topics: byId.get(y.id).topics, allowed: byId.get(y.id).allowed, current: x.selected, candidate: y.selected }));
}

// 짝 비교(확인용 세트, current r1 기준): 완전 적중을 새로 얻은/잃은 양성 질의 수, 불필요 선택이 준/는 질의 수(무관 질의 포함).
// current r2 도 같은 방식으로 넣어 LLM 변동만으로 생기는 차이의 크기를 함께 본다.
const paired = {};
const fullOf = (row) => { const item = byId.get(row.id); return item.topics.length > 0 && item.topics.every((topic) => hit(topic, row.selected)); };
const extraOf = (row) => { const item = byId.get(row.id); const ok = [...item.topics.flat(), ...item.allowed]; return row.selected.filter((name) => !ok.some((fragment) => name.includes(fragment))).length; };
for (const d of data) {
  if (!ref1 || d === ref1) continue;
  const pairs = d.results.map((r, i) => [ref1.results[i], r]).filter(([x, y]) => !x.error && !y.error && byId.get(y.id).set !== "calibration");
  const positives = pairs.filter(([x]) => byId.get(x.id).topics.length > 0);
  paired[key(d)] = {
    vs: key(ref1), pairs: pairs.length,
    fullGained: positives.filter(([x, y]) => !fullOf(x) && fullOf(y)).map(([, y]) => y.id),
    fullLost: positives.filter(([x, y]) => fullOf(x) && !fullOf(y)).map(([, y]) => y.id),
    extraFewer: pairs.filter(([x, y]) => extraOf(y) < extraOf(x)).length,
    extraMore: pairs.filter(([x, y]) => extraOf(y) > extraOf(x)).length
  };
}

const out = { dir, files: files.sort(), metrics, globalOnly, agreement, laneDiff, latency, changed, paired };
writeFileSync(`${dir}/analysis.json`, JSON.stringify(out, null, 1));
for (const k of Object.keys(metrics).sort()) {
  for (const s of ["heldout", "real", "verify", "calibration"]) {
    const m = metrics[k][s];
    const g = globalOnly[k][s];
    console.log(`${k.padEnd(14)} ${s.padEnd(11)} n=${m.n} err=${m.errors} tR=${m.topicRecall} fR=${m.fullRecall}(${m.fullHits}/${m.positives}) extra=${m.extra} negClean=${m.negClean}(${m.negCleanCount}/${m.negatives}) negEmpty=${m.negEmpty} avg=${m.avgSelected} p50=${m.p50} p95=${m.p95} | globalOnly tR=${g.topicRecall} extra=${g.extra} negClean=${g.negClean}`);
  }
}
console.log("agreement", JSON.stringify(agreement));
console.log("laneDiff", JSON.stringify(laneDiff));
console.log("paired", JSON.stringify(paired));
console.log(`-> ${dir}/analysis.json`);
