// 출처 번호 검증(읽기만): 실행 로그의 모든 컨텍스트 글에서 번호 하나가 자료 하나만 가리키고, 같은 자료는 번호 하나만 갖는지 본다.
// 외부 기준은 글에 적힌 「[번호] 제목 + 본문」이다(번호를 만드는 코드를 쓰지 않는다). 템플릿 라이터가 만든 글을 대상으로 한다.
// 사용: node test/20261126/labels/run.mjs <서버> <실행 번호…>
// 결과: test/20261126/labels/verify/run_<번호>.json
import { mkdirSync, writeFileSync } from "node:fs";

const [origin, ...ids] = process.argv.slice(2);
if (!origin || ids.length === 0) throw new Error("서버 주소와 실행 번호가 필요하다");
mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
let failedRuns = 0;

for (const id of ids) {
  const run = await (await fetch(`${origin}/api/admin/runs/${id}`)).json();
  const texts = [run.context, run.budget?.original, ...(run.plan?.items ?? []).map((item) => item.context)].filter(Boolean);
  // 글의 블록을 실행에 저장된 자료 전체(제목 + 본문)와 대조한다. 제목은 여러 줄일 수 있고, 의존 글로 옮겨 적힌 사본은
  // 유사도 점수(아이템마다 다르다) · 줄 끝 공백 · 머리글 단계가 다르므로 그 셋만 지우고 비교한다.
  const flat = (text) => text.replace(/ \((?:질의와의 유사도 [\d.]+|질의에 적힌 표기와 일치)\)/g, "").replace(/^#{1,6} /gm, "").replace(/\s+/g, "");
  const materials = new Map(); // 정규화한 자료 → 길이순 대조용
  for (const material of (run.pairs ?? []).flatMap((pair) => pair.materials ?? [])) materials.set(flat(`${material.title}\n${material.text}`), material.title);
  const known = [...materials.keys()].sort((a, b) => b.length - a.length);
  const materialsOf = new Map(); // 번호 → 자료
  const numbersOf = new Map(); // 조사원 + 자료 → 번호
  const unmatched = [];
  let heads = 0;
  let shortened = 0;
  for (const text of texts) {
    for (const head of text.matchAll(/^\[(R\d+-\d+)\] /gm)) {
      heads += 1;
      const label = head[1];
      const rest = flat(text.slice(head.index + head[0].length, head.index + head[0].length + 20000));
      let material = known.find((key) => rest.startsWith(key));
      if (material === undefined) {
        // 크기 맞춤이 뒤 단락을 덜어낸 블록: 앞부분이 100자 이상 같고 그만큼 같은 자료가 하나뿐일 때만 그 자료로 본다.
        const common = known.map((key) => { let n = 0; while (n < key.length && key[n] === rest[n]) n += 1; return [n, key]; }).sort((a, b) => b[0] - a[0]);
        if (common.length > 0 && common[0][0] >= 100 && common[0][0] > (common[1]?.[0] ?? 0)) {
          material = common[0][1];
          shortened += 1;
        }
      }
      if (material === undefined) {
        unmatched.push({ label, start: rest.slice(0, 60) });
        continue;
      }
      materialsOf.set(label, (materialsOf.get(label) ?? new Set()).add(material));
      const key = `${label.split("-")[0]} ${material}`;
      numbersOf.set(key, (numbersOf.get(key) ?? new Set()).add(label));
    }
  }
  const shared = [...materialsOf].filter(([, found]) => found.size > 1).map(([label, found]) => ({ label, materials: [...found].map((key) => materials.get(key).slice(0, 80)) }));
  const split = [...numbersOf].filter(([, labels]) => labels.size > 1).map(([key, labels]) => ({ title: materials.get(key.split(" ")[1]).slice(0, 80), labels: [...labels] }));
  const checks = [
    { name: "번호가 붙은 블록이 있고 모두 저장된 자료와 대조된다", ok: heads > 0 && unmatched.length === 0, actual: { heads, shortened, unmatched: unmatched.slice(0, 20), unmatchedCount: unmatched.length } },
    { name: "번호 하나는 자료 하나만 가리킨다", ok: shared.length === 0, actual: shared },
    { name: "같은 자료는 번호 하나만 갖는다", ok: split.length === 0, actual: split }
  ];
  const failed = checks.filter((entry) => !entry.ok);
  if (failed.length > 0) failedRuns += 1;
  writeFileSync(new URL(`./verify/run_${id}.json`, import.meta.url), JSON.stringify({ at: new Date().toISOString(), origin, run: Number(id), items: run.plan?.items?.length ?? 0, labels: materialsOf.size, heads, materials: numbersOf.size, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
  console.log(`run ${id}: checks ${checks.length - failed.length}/${checks.length} labels=${materialsOf.size} items=${run.plan?.items?.length ?? 0} heads=${heads} shortened=${shortened} unmatched=${unmatched.length} shared=${shared.map((entry) => entry.label).join(",")} split=${split.length}`);
}
process.exitCode = failedRuns > 0 ? 1 : 0;
