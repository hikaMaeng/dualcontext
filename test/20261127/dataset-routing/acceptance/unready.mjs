// (a) 보충: 빌드하지 않은 데이터셋(empty)을 가리키는 조사원이 「준비 상태」를 보이고 라우팅 후보에서 빠지는지(임베딩 점검의 not-candidate).
// 사용: node acceptance/unready.mjs <임시 인스턴스 origin>   — 만든 데이터셋 · 조사원은 끝에 지운다.
import { readFileSync } from "node:fs";
import { client, draftOf, save, verdict, results } from "./lib.mjs";

const [origin] = process.argv.slice(2);
const { api } = client(origin);
const extract = JSON.parse(readFileSync(new URL("./out/extract.json", import.meta.url), "utf8"));
const source = { kind: "upload", uploadId: extract.uploadId, files: ["sample.docx"] };
const ds = (await api("/datasets", { method: "POST", body: { name: "dsacc-unbuilt", source, mapping: null, chunking: { method: "recursive", maxTokens: 128, overlapTokens: 0, minTokens: 0, headingPrefix: false, stripFrontMatter: true, tokenizer: { kind: "builtin" } }, embedding: { model: "", dimensions: null, mrlDimensions: null, documentPrefix: "", queryPrefix: "", inputLimit: null } } })).json;
verdict("빌드 전 데이터셋 readiness = empty", ds.readiness === "empty", { id: ds.id, readiness: ds.readiness });
const saved = (await api("/researchers", { method: "POST", body: { name: "냉각 설비 지침(빌드 전)", description: "제2공장 냉각 설비의 냉각수 교체 주기, 펌프 진동 기준, 열교환기 개스킷 교체를 정리한 점검 지침.", keywords: ["냉각수", "펌프"], type: "pgvector", config: { datasetId: ds.id, topK: 3 }, enabled: true, router: null, groupId: 1, procedureIds: [] } })).json;
verdict("조사원 응답 datasetReadiness = empty", saved.datasetReadiness === "empty", { id: saved.id, readiness: saved.datasetReadiness });
const draft = await draftOf(api, saved.id);
const check = await api("/authoring/embedding-check", { method: "POST", body: { draft, queries: [{ researcherId: saved.id, text: "냉각수는 몇 운용시간마다 교체해야 해?", kind: "manual", purpose: "tune", expect: "select", expectedOthers: [], source: { generator: "manual" } }] } });
const row = check.json?.rows?.[0];
verdict("임베딩 점검: 후보 아님(not-candidate)", row?.funnel?.embedding?.reason === "not-candidate" && row.selected === false, { status: check.status, embedding: row?.funnel?.embedding, undecided: row?.undecided });
const preview = await api("/router/preview", { method: "POST", body: { query: "냉각수는 몇 운용시간마다 교체해야 해?", procedures: false, draft } });
const cand = (preview.json?.candidates ?? []).flatMap((c) => c.items).filter((i) => i.name === draft.name);
verdict("미리보기(초안): 후보 목록에 없음 또는 통과 못 함", preview.status === 200 && cand.every((i) => !i.passed), { status: preview.status, cand, selected: preview.json?.selected });
await api(`/researchers/${saved.id}`, { method: "DELETE" });
const del = await api(`/datasets/${ds.id}`, { method: "DELETE" });
verdict("정리(조사원 · 데이터셋 삭제)", del.status === 204, { status: del.status });
save("unready.json", { origin, check: check.json, preview: preview.json, results });
