// (c) 5단계: PDF · DOCX 표본을 임시 인스턴스에 올려 미리보기 · 빌드하고, 실제 적재 청크를 DB 에서 꺼내 out/ 에 남긴다.
// 사용: node acceptance/extract.mjs <origin> <container> <표본 폴더> [hf 토크나이저 모델]
// 데이터셋 A: 내장 토크나이저(재귀 128, 겹침 0, 제목 접두 끔 → 청크를 이으면 추출 글이 된다).
// 데이터셋 B: 같은 설정 + 허깅페이스 tokenizer.json(앱이 직접 받는다) — 모델 토크나이저 경로가 배포본에서 도는지와 token_count 기준을 본다.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { client, save, sleep, verdict, results } from "./lib.mjs";

const [origin, container, dir, hfModel = "intfloat/multilingual-e5-small"] = process.argv.slice(2);
const { api } = client(origin);
const files = ["sample-pymupdf.pdf", "sample-chromium.pdf", "sample.docx"];
const psqlJson = (sql) => JSON.parse(execFileSync("docker", ["exec", "-u", "postgres", container, "psql", "-h", "/var/run/postgresql", "-d", "dualcontext", "-At", "-c", sql], { encoding: "utf8", maxBuffer: 1 << 28 }).trim() || "null");

let uploadId;
for (const name of files) {
  const query = `?name=${encodeURIComponent(name)}${uploadId ? `&uploadId=${uploadId}` : ""}`;
  const res = await api(`/dataset-uploads${query}`, { method: "PUT", raw: readFileSync(path.join(dir, name)) });
  verdict(`업로드 ${name}`, res.status === 201, { status: res.status, file: res.json?.file });
  uploadId = res.json.uploadId;
}
const source = { kind: "upload", uploadId, files };
const chunking = (tokenizer) => ({ method: "recursive", maxTokens: 128, overlapTokens: 0, minTokens: 0, headingPrefix: false, stripFrontMatter: true, tokenizer });
const preview = await api("/datasets/preview", { method: "POST", body: { source, chunking: chunking({ kind: "builtin" }), embedding: { documentPrefix: "", inputLimit: null }, limit: 20 } });
verdict("미리보기", preview.status === 200, { documents: preview.json?.documents?.length, warnings: preview.json?.warnings, tokenizer: preview.json?.tokenizer, stats: preview.json?.stats });
const previewHf = await api("/datasets/preview", { method: "POST", body: { source, chunking: chunking({ kind: "huggingface", model: hfModel }), embedding: { documentPrefix: "", inputLimit: null }, limit: 20 } });
verdict(`미리보기(HF ${hfModel})`, previewHf.status === 200, { warnings: previewHf.json?.warnings, tokenizer: previewHf.json?.tokenizer, stats: previewHf.json?.stats });

async function buildDataset(name, tokenizer) {
  const created = await api("/datasets", { method: "POST", body: { name, description: "acceptance (c)", source, mapping: null, chunking: chunking(tokenizer), embedding: { model: "", dimensions: null, mrlDimensions: null, documentPrefix: "", queryPrefix: "", inputLimit: null } } });
  if (created.status !== 201) throw new Error(`dataset ${created.status} ${JSON.stringify(created.json)}`);
  const id = created.json.id;
  let build = (await api(`/datasets/${id}/builds`, { method: "POST", body: { resync: false } })).json;
  const until = Date.now() + 20 * 60_000;
  while (!["ready", "failed", "cancelled"].includes(build.status) && Date.now() < until) {
    await sleep(2000);
    build = (await api(`/datasets/${id}/builds/${build.id}`)).json;
  }
  verdict(`빌드 ${name}`, build.status === "ready", { status: build.status, counts: build.counts, errorCode: build.errorCode, error: build.error, table: build.tableName });
  const table = psqlJson(`select to_json(table_name) from dataset_builds where id = ${Number(build.id)}`);
  const chunks = psqlJson(`select coalesce(json_agg(json_build_object('docId', doc_id, 'chunkIndex', chunk_index, 'title', title, 'body', body, 'tokenCount', token_count) order by doc_id, chunk_index), '[]') from "${table}"`);
  return { id, build, table, chunks };
}

const builtin = await buildDataset("dsacc-docs-builtin", { kind: "builtin" });
const hf = await buildDataset(`dsacc-docs-hf`, { kind: "huggingface", model: hfModel });
const search = await api(`/datasets/${builtin.id}/search`, { method: "POST", body: { query: "판형 열교환기 개스킷은 몇 년마다 바꿔?", topK: 3 } });
verdict("시험 검색(표 셀 내용)", search.status === 200 && search.json.hits.length > 0, search.json?.hits?.map((h) => ({ doc: h.docId, score: h.score, head: h.body.slice(0, 60) })));
save("extract.json", { origin, uploadId, hfModel, preview: preview.json, previewHf: previewHf.json, builtin, hf, search: search.json, results });
