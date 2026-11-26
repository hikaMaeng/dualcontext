// 토큰 구성 API 검증: 격리 인스턴스에 이미 있는 실행(test/20261125/budget/run.mjs 가 만든 것)의 장부에서 **따로 더한 값**과 API 의 구성을 대조한다.
// 사용: node test/20261126/composition/run.mjs <격리 인스턴스>
// 결과: test/20261126/composition/verify/result.json
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const origin = process.argv[2];
if (!origin || origin.includes(":18081")) throw new Error("격리 인스턴스 주소가 필요하다");
const { runs } = JSON.parse(readFileSync(new URL("../../20261125/budget/verify/result.json", import.meta.url), "utf8"));
const get = async (path) => {
  const response = await fetch(`${origin}/api/admin${path}`);
  return { status: response.status, body: await response.json() };
};
const checks = [];
const check = (name, actual, expected) => checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });

const a = [runs.plain, runs.small];
const b = [runs.planned];
const { status, body } = await get(`/runs/composition?a=${a.join(",")},999999&b=${b[0]}`);
check("응답 200", status, 200);
check("A 의 실행과 없는 번호", [body.a.runs.map((run) => run.id), body.a.missing, body.b.runs.map((run) => run.id)], [a, [999999], b]);

for (const [name, side, ids] of [["A", body.a, a], ["B", body.b, b]]) {
  // 외부 기준: 실행 상세의 장부 항목을 여기서 직접 더한다(구성 계산 코드를 쓰지 않는다).
  const details = await Promise.all(ids.map(async (id) => (await get(`/runs/${id}`)).body));
  const entries = details.flatMap((run) => run.usage.entries);
  const generation = entries.filter((entry) => entry.kind === "chat" && entry.stage !== "run-search" && entry.node !== "answer:before" && entry.node !== "answer:after");
  const compare = entries.filter((entry) => entry.kind === "chat" && (entry.node === "answer:before" || entry.node === "answer:after"));
  const tokens = (list) => list.reduce((total, entry) => total + entry.input + entry.output, 0);
  const whole = tokens(generation);
  const composition = side.composition;
  check(`${name}: 생성 합계`, tokens([composition.chat.generation]), whole);
  check(`${name}: 비교 답변 합계는 분리(0 보다 크다)`, [tokens([composition.chat.compare]), tokens(compare) > 0], [tokens(compare), true]);
  check(`${name}: 임베딩 입력 합`, Object.values(composition.embedding).reduce((total, entry) => total + entry.input, 0), entries.filter((entry) => entry.kind === "embedding").reduce((total, entry) => total + entry.input, 0));
  const by = (key) => {
    const map = {};
    for (const entry of generation) map[key(entry)] = (map[key(entry)] ?? 0) + entry.input + entry.output;
    return Object.fromEntries(Object.entries(map).sort());
  };
  const table = (rows) => Object.fromEntries(rows.map((row) => [row.key, row.input + row.output]).sort());
  check(`${name}: 공정별 토큰`, table(composition.stages), by((entry) => entry.stage));
  check(`${name}: 노드 종류별 토큰`, table(composition.nodes), by((entry) => entry.node.split(":")[0]));
  check(`${name}: 비중 = 토큰 / 생성 합계, 합은 1`, [composition.stages.every((row) => Math.abs(row.share - (row.input + row.output) / whole) < 1e-9), Math.abs(composition.stages.reduce((total, row) => total + row.share, 0) - 1) < 1e-9, Math.abs(composition.nodes.reduce((total, row) => total + row.share, 0) - 1) < 1e-9], [true, true, true]);
  check(`${name}: 노드 × 공정 칸의 합 = 생성 합계`, tokens(composition.cells), whole);
  check(`${name}: 라우터 토큰 합 = 조사원 라우터 항목의 합`, tokens(composition.routers), tokens(generation.filter((entry) => entry.router)));
  const routes = details.flatMap((run) => run.usage.routes ?? []);
  const sum = (list, key) => list.reduce((total, entry) => total + entry[key], 0);
  check(`${name}: 판정 · 후보 · 고른 수 · 빈 판정`, [sum(composition.routers, "judged"), sum(composition.routers, "candidates"), sum(composition.routers, "selected"), sum(composition.routers, "empty")], [routes.length, sum(routes, "candidates"), sum(routes, "selected"), routes.filter((route) => route.selected === 0).length]);
  check(`${name}: 자료 토큰`, sum(composition.materials, "tokens"), sum(details.flatMap((run) => run.usage.materials), "tokens"));
  check(`${name}: 맞춤 건수`, sum(composition.fits, "count"), details.reduce((total, run) => total + run.budget.fits.length, 0));
  check(`${name}: 최종 컨텍스트 토큰 합`, composition.contextTokens, details.reduce((total, run) => total + run.usage.context.tokens, 0));
  check(`${name}: 실행별 합계`, side.runs.map((run) => run.total), details.map((run) => tokens(run.usage.entries.filter((entry) => entry.kind === "chat" && entry.stage !== "run-search" && !["answer:before", "answer:after"].includes(entry.node)))));
}
check("b 가 없으면 null", (await get(`/runs/composition?a=${a[0]}`)).body.b, null);
for (const query of ["", "a=x", "a=5-1", "a=1-500", `a=${a[0]}&b=zz`]) check(`잘못된 요청 400: ${query || "(없음)"}`, (await get(`/runs/composition?${query}`)).status, 400);

mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
const failed = checks.filter((entry) => !entry.ok);
writeFileSync(new URL("./verify/result.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), origin, runs: { a, b }, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
console.log(`checks ${checks.length - failed.length}/${checks.length}`);
for (const entry of failed) console.log("FAIL", entry.name, JSON.stringify(entry.actual), "!=", JSON.stringify(entry.expected));
process.exitCode = failed.length > 0 ? 1 : 0;
