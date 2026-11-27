// 라우팅 작성 지원 설계(apps/dualcontext/docs/routing-authoring-design.md)의 「앞선 분석에서 확인된 것」 표를 분석 기록(routing_findings)으로 옮긴다.
// 관리 API(POST /routing-findings)만 쓴다. 대화 기록 자동 수집은 하지 않는다(설계: 표의 항목만 수동으로 옮긴다).
//
//   node test/20261127/routing-findings-seed.mjs [--dry-run]
//   ADMIN_URL 환경 변수: 기본 http://127.0.0.1:18081/api/admin
//
// 대상: 조사원 이름 조각(target.researcher)이 맞는 첫 조사원. 없으면 그룹(target.group 이름 조각, 없으면 기본 그룹 1 「전역」).
// 같은 대상에 같은 관측이 이미 있으면 건너뛴다(다시 돌려도 중복이 생기지 않는다). 상태는 open, 작성 주체는 seed 스크립트다.
// 기록은 작성자에게 보이는 자료다: 설명을 자동으로 바꾸지 않는다. settings 에는 관측 당시 설정(보고서에 적힌 값)만 옮겼다.

const base = process.env.ADMIN_URL ?? "http://127.0.0.1:18081/api/admin";
const dryRun = process.argv.includes("--dry-run");
const author = "seed:test/20261127/routing-findings-seed.mjs";

const findings = [
  {
    target: { researcher: ["크롤"], group: [] },
    observation: "크롤 조사원이 0.692(1위 「소프트웨어 개발 질의응답」 0.7476, 격차 0.0556)로 마진에 밀려 탈락했다. 설명 · 키워드를 실제 크롤한 장(가상환경 · 예외 · 자료구조)에 맞춰 고친 뒤 같은 질의에서 선택됐다. 라벨 질의에 맞춘 조정일 수 있어 일반화는 검증하지 않았다.",
    evidence: { runIds: [194, 196, 202, 204], queries: [], reports: ["test/20261115/new-researchers_report.md"] },
    settings: { embedding: { topK: 3, minScore: 0.67, margin: 0.05 } }
  },
  {
    target: { researcher: ["웹 검색", "웹"], group: [] },
    observation: "웹 검색 설명을 「내부 자료에 없는 일반 사실을 웹에서」에서 시점 민감 정보 전용으로 좁히자 LLM 라우팅의 무관 질의 정답이 1/12 → 12/12, 임베딩 라우팅은 11/12 → 10/12 가 됐다. 만능 문구는 LLM 단계의 오선택을 부른다.",
    evidence: { runIds: [], queries: [], reports: ["test/20261113/dualcontext-routing-none_report.md"] },
    settings: null
  },
  {
    target: { researcher: [], group: ["코드"] },
    observation: "코드베이스 조사원 29개를 더한 뒤 88질의 전부 적중이 66 → 65 로 줄었고, 코드와 무관한 질의 9개에 코드 조사원이 끼어들었다(예: TCP/UDP 질의가 「소프트웨어 개발」 대신 「코드: issus」). 새 조사원이 남의 질의를 빼앗는지 검사가 필요하다.",
    evidence: { runIds: [], queries: [], reports: ["test/20261115/workspace-researchers_report.md"] },
    settings: null
  },
  {
    target: { researcher: [], group: [] },
    observation: "넓은 임베딩 후보(topK 6, minScore 0.6, margin 1)의 주제 · 완전 재현율은 0.969~1 이지만 불필요 선택이 평균 3.59 이상이었다(heldout · real). 후보 단계 탈락과 최종 선택 거절을 나눠 봐야 한다.",
    evidence: { runIds: [], queries: [], reports: ["test/20261115/route-eval_report.md"] },
    settings: { embedding: { topK: 6, minScore: 0.6, margin: 1 } }
  },
  {
    target: { researcher: [], group: [] },
    observation: "조사원은 선택됐지만(0.6856) 행이 모두 자료 기준 0.72 미만이라 자료가 0개였다(#36 → #37). 선택과 수집을 이어서 측정해야 하며, 이 경우는 문구가 아니라 데이터 · 자료 minScore 문제다.",
    evidence: { runIds: [36, 37], queries: [], reports: ["test/20261114/dualcontext-per-run-analysis_report.md"] },
    settings: { collect: { minScore: 0.72 } }
  },
  {
    target: { researcher: [], group: ["코드"] },
    observation: "코드 그룹은 질의가 조사원 이름을 직접 말할 때만 고르는 LLM 라우터로 운영했다(미리보기 6건). 이 그룹의 조사원 설명 · 키워드에는 그 이름이 들어가야 한다. 출처는 세션 「조사원 그룹 기반 라우팅」의 운영 데이터이며 커밋된 보고서는 없다.",
    evidence: { runIds: [], queries: [], reports: [] },
    settings: null
  }
];

const request = async (method, path, body) => {
  const response = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 200)}`);
  return text === "" ? null : JSON.parse(text);
};

const researchers = await request("GET", "/researchers");
const groups = await request("GET", "/researcher-groups");
const pick = (list, fragments) => list.find((entry) => fragments.some((fragment) => entry.name.includes(fragment)));

let created = 0;
let skipped = 0;
for (const finding of findings) {
  const researcher = pick(researchers, finding.target.researcher);
  const group = researcher ? null : (pick(groups, finding.target.group) ?? groups.find((entry) => entry.id === 1) ?? groups[0]);
  const target = researcher ? { kind: "researcher", id: researcher.id } : { kind: "group", id: group.id };
  const label = researcher ? `조사원 ${researcher.name}` : `그룹 ${group.name}`;
  const existing = await request("GET", `/routing-findings?targetKind=${target.kind}&targetId=${target.id}`);
  if (existing.some((entry) => entry.observation === finding.observation)) {
    skipped += 1;
    console.log(`skip (exists) -> ${label}`);
    continue;
  }
  if (dryRun) {
    console.log(`dry-run -> ${label}: ${finding.observation.slice(0, 40)}…`);
    continue;
  }
  const saved = await request("POST", "/routing-findings", { target, observation: finding.observation, evidence: finding.evidence, settings: finding.settings, author, status: "open" });
  created += 1;
  console.log(`created #${saved.id} -> ${label}`);
}
console.log(`findings: created ${created}, skipped ${skipped}, total ${findings.length}${dryRun ? " (dry-run)" : ""}`);
