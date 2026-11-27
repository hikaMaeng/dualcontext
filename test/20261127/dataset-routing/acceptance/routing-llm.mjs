// (d) R1 LLM 단계: 저장된 설정 그대로의 점검(POST /authoring/checks, stages embedding+llm, repeats 3)과 실제 라우팅(POST /router/preview 3회)을 비교한다.
// 갈래 둘: ① LLM 단계만 있는 그룹 라우터(dsacc 그룹) ② 기본 전역 라우터(embedding topK6 min0.6 → llm topK4).
// 사용: node acceptance/routing-llm.mjs <임시 인스턴스 origin> setup|run
// setup 은 임시 인스턴스에만 만든다: LLM 라우터 · 그룹 · 그룹 조사원 4개(그중 「행사 게시판 자료」는 R3 용으로 일부러 틀린 설명), 웹 검색 끔(미리보기 LLM 호출 수를 줄인다).
import { readFileSync, existsSync } from "node:fs";
import { client, outDir, runCheck, save, verdict, results } from "./lib.mjs";

const [origin, phase = "run"] = process.argv.slice(2);
const { api } = client(origin);
const stateFile = `${outDir}routing-state.json`;

async function setup() {
  const defaults = (await api("/router/defaults")).json;
  const prompt = defaults.prompts.researcher;
  const routers = (await api("/routers")).json;
  let router = routers.find((r) => r.name === "dsacc LLM 라우터");
  if (!router) router = (await api("/routers", { method: "POST", body: { name: "dsacc LLM 라우터", stage: { steps: [{ type: "llm", topK: 2, prompt, showScores: false, allowNone: true, parts: false, onError: "none" }] } } })).json;
  const groups = (await api("/researcher-groups")).json;
  let group = groups.find((g) => g.name === "dsacc 그룹");
  if (!group) group = (await api("/researcher-groups", { method: "POST", body: { name: "dsacc 그룹", description: "인수 검증용 LLM 라우터 그룹", routerId: router.id } })).json;
  const datasets = (await api("/datasets")).json;
  const ds = (name) => datasets.find((d) => d.name === name)?.id;
  const specs = [
    { name: "법률 용어 사전 (dsacc)", description: "법률 용어의 뜻과 정의를 한자 표기와 함께 설명하는 사전. 합병, 소멸, 승계 같은 법률 개념이 무엇인지 묻는 질의를 맡는다.", keywords: ["법률", "용어", "정의"], datasetId: ds("ds_legal_terms") },
    { name: "의학 문제은행 (dsacc)", description: "내과 등 과목별 임상 의학 문제와 정답. 환자의 증상, 검사 소견, 진단과 치료 선택을 묻는 의학 질의를 맡는다.", keywords: ["진단", "치료", "환자"], datasetId: ds("ds_medical_exam") },
    { name: "산업 뉴스 (dsacc)", description: "반도체, 클라우드, 에너지 등 산업 이슈를 다루는 한국어 뉴스. 기업과 공급망, 규제, 투자 동향이 산업에 미치는 영향을 묻는 질의를 맡는다.", keywords: ["산업", "반도체", "투자"], datasetId: ds("ds_industry_news") },
    // R3: 데이터는 냉각 설비 점검 지침(PDF · DOCX)인데 설명은 엉뚱하다(일부러 나쁜 설명).
    { name: "행사 게시판 자료", description: "사내 행사 사진과 동호회 공지를 모아 둔 게시판 자료.", keywords: ["행사", "동호회"], datasetId: ds("dsacc-docs-builtin") }
  ];
  const listed = (await api("/researchers")).json;
  const ids = {};
  for (const spec of specs) {
    const existing = listed.find((r) => r.name === spec.name);
    const body = { name: spec.name, description: spec.description, keywords: spec.keywords, type: "pgvector", config: { datasetId: spec.datasetId, topK: 3 }, enabled: true, router: null, groupId: group.id, procedureIds: [] };
    const saved = existing ? (await api(`/researchers/${existing.id}`, { method: "PUT", body })).json : (await api("/researchers", { method: "POST", body })).json;
    ids[spec.name] = saved.id;
  }
  const web = listed.find((r) => r.type === "duckduckgo");
  if (web && web.enabled) await api(`/researchers/${web.id}`, { method: "PUT", body: { name: web.name, description: web.description, keywords: web.keywords, type: web.type, config: web.config, enabled: false, router: web.router, groupId: web.groupId, procedureIds: web.procedureIds } });
  const state = { router: router.id, group: group.id, groupName: "dsacc 그룹", ids, bad: ids["행사 게시판 자료"], webDisabled: web?.id ?? null };
  save("routing-state.json", state);
  console.log(JSON.stringify(state));
}

const queries = [
  "냉각수는 몇 운용시간마다 교체해야 해?",
  "펌프 진동이 7.1 mm/s 를 넘으면 어떻게 해?",
  "합병의 법률적 정의가 뭐야?",
  "소멸시효는 무슨 뜻이야?",
  "당뇨 환자의 첫 치료 선택은?",
  "반도체 공급망 규제가 기업 투자에 미치는 영향",
  "코스피가 오늘 하락한 원인",
  "주말에 뭐 하고 놀까?"
];

async function run() {
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const asQuery = (researcherId) => (text) => ({ researcherId, text, kind: "manual", purpose: "tune", expect: "select", expectedOthers: [], source: { generator: "manual" } });
  const { draftOf } = await import("./lib.mjs");
  const lanes = [
    { lane: "dsacc 그룹(LLM 단계만)", group: "dsacc 그룹", target: state.bad },
    { lane: "전역(embedding→llm)", group: "전역", target: (await api("/researchers")).json.find((r) => r.name === "법률 용어 사전").id }
  ];
  // 점검 둘은 서버가 동시에 2개까지 돌린다. 미리보기는 그동안 차례로 3회씩.
  const checkJobs = lanes.map(async (lane) => {
    const draft = await draftOf(api, lane.target);
    return { ...lane, draft, ...(await runCheck(api, { draft, queries: queries.map(asQuery(lane.target)), stages: ["embedding", "llm"], repeats: 3, compareBaseline: false })) };
  });
  const previews = [];
  for (const query of queries) {
    for (let i = 0; i < 3; i++) {
      const res = await api("/router/preview", { method: "POST", body: { query, procedures: false } });
      previews.push({ query, i, status: res.status, groups: res.json?.asked?.[0]?.groups?.map((g) => ({ group: g.group, mode: g.mode, selected: g.selected, steps: g.steps })) ?? null, scores: res.json?.scores, chat: (res.json?.usage?.requests ?? []).filter((r) => r.output > 0).map(({ seq, at, ms, ...r }) => r) });
    }
  }
  const checks = await Promise.all(checkJobs);
  const report = [];
  for (const lane of checks) {
    const rows = lane.check.result?.rows ?? [];
    const targetName = lane.draft.name;
    for (const row of rows) {
      const ps = previews.filter((p) => p.query === row.query.text);
      const sel = ps.map((p) => p.groups?.find((g) => g.group === lane.group)?.selected ?? []);
      const previewHits = sel.filter((s) => s.includes(targetName)).length;
      const previewMajority = previewHits * 2 > sel.length;
      const firstCheckSet = [...(row.selected ? [targetName] : []), ...row.selectedOthers].sort();
      const previewSets = sel.map((s) => [...s].sort().join(","));
      const previewScore = ps[0]?.scores?.find((s) => s.name === targetName)?.score ?? null;
      report.push({
        lane: lane.lane, query: row.query.text,
        check: { selected: row.selected, llm: row.funnel.llm, others: row.selectedOthers, embedding: row.funnel.embedding ? { score: row.funnel.embedding.score, passed: row.funnel.embedding.passed, reason: row.funnel.embedding.reason } : null },
        preview: { hits: previewHits, runs: sel.length, majority: previewMajority, sets: previewSets, score: previewScore },
        targetAgrees: row.selected === previewMajority,
        // 점검의 선택 집합(대상 = 과반, 다른 조사원 = 첫 회)이 미리보기 3회 중 몇 번과 똑같은가.
        checkSet: firstCheckSet, checkSetMatches: previewSets.filter((s) => s === firstCheckSet.join(",")).length
      });
    }
    // 프롬프트 동일성: 점검 장부의 채팅 요청 입력 토큰 집합과 같은 질의의 미리보기 채팅 요청 입력 토큰을 견준다.
    const chatInputs = (lane.check.result?.usage?.requests ?? []).filter((r) => r.output > 0).map((r) => r.input);
    report.push({ lane: lane.lane, checkId: lane.check.id, status: lane.check.status, estimate: lane.estimate, chatRequests: chatInputs.length, chatInputTokens: [...new Set(chatInputs)].sort((a, b) => a - b), snapshotRouter: lane.check.snapshot?.router, compared: lane.check.snapshot?.compared });
  }
  for (const row of report.filter((r) => r.query)) verdict(`${row.lane} 「${row.query}」 대상 선택(점검 과반 ${row.check.llm?.selected}/${row.check.llm?.runs} = 미리보기 과반 ${row.preview.hits}/${row.preview.runs})`, row.targetAgrees, { embedding: row.check.embedding, previewScore: row.preview.score, others: row.check.others, previewSets: row.preview.sets });
  save("routing-llm.json", { origin, queries, previews, report, checks: checks.map((c) => ({ lane: c.lane, check: c.check, estimate: c.estimate })), results });
}

if (phase === "setup") await setup();
else await run();
