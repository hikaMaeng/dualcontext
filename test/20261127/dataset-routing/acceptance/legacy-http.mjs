// (b) 교차 확인: 배포 번들(임시 이전 인스턴스)의 점검 수집 단계가 옛 조사원(config.table)에서 돌려주는 자료 수 · 최고 점수를
// legacy-compare 의 옛 코드(096f753) 결과와 맞춘다. 질의 임베딩은 서버가 AI 서버 설정 모델로 만든다(비교 스크립트도 같은 서버 · 모델).
// 사용: node acceptance/legacy-http.mjs <origin> <legacy-compare.json>
import { readFileSync } from "node:fs";
import { client, draftOf, runCheck, save, verdict, results } from "./lib.mjs";

const [origin, compareFile] = process.argv.slice(2);
const { api } = client(origin);
const compare = JSON.parse(readFileSync(compareFile, "utf8"));
// 조사원마다 자기 행 제목 질의 2개(임베딩 단계 통과 가능성이 높다).
const picks = [2, 11, 13, 22];
const out = [];
for (const id of picks) {
  const rows = compare.detail.filter((row) => row.researcher === id);
  // 수집 설정(config)은 저장된 값 그대로, 라우팅만 「항상 고르는」 개별 라우터로 바꾼다: 수집 단계가 모든 질의에서 돌게.
  const draft = await draftOf(api, id, { router: { steps: [{ type: "embedding", topK: 1, minScore: 0, margin: 1, parts: false, onError: "skip" }] } });
  const queries = rows.map((row) => ({ researcherId: id, text: row.query, kind: "manual", purpose: "tune", expect: "select", expectedOthers: [], source: { generator: "manual" } }));
  const full = rows;
  // compare 의 query 는 80자로 잘렸다: 원문이 80자를 넘으면 건너뛴다.
  const usable = queries.filter((q) => q.text.length < 80);
  if (usable.length === 0) continue;
  const { check } = await runCheck(api, { draft, queries: usable, stages: ["embedding", "collect"], repeats: 1, compareBaseline: false });
  for (const row of check.result?.rows ?? []) {
    const expected = full.find((item) => item.query === row.query.text);
    const old = Array.isArray(expected?.old) ? expected.old : [];
    const oldTop = old.filter((m) => m.score !== null && m.score !== undefined).reduce((max, m) => Math.max(max, m.score), -1);
    const got = row.funnel.collect;
    const entry = { researcher: id, query: row.query.text, selected: row.selected, embedding: row.funnel.embedding?.score ?? null, http: got, old: { materials: old.length, topScore: oldTop < 0 ? null : oldTop } };
    out.push(entry);
    if (got) verdict(`R${id} 「${row.query.text.slice(0, 30)}」 자료 수 · 최고 점수 = 옛 코드`, got.materials === old.length && (got.topScore === null ? oldTop < 0 : Math.abs(got.topScore - oldTop) < 1e-3), entry);
    else verdict(`R${id} 「${row.query.text.slice(0, 30)}」 수집 단계 실행됨`, false, entry);
  }
}
save("legacy-http.json", { origin, out, results });
