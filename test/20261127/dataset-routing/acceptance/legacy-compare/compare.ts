// 같은 질의 벡터로 옛 수집(096f753 collectPgvector) · 새 수집(HEAD collectPgvector) · 새 데이터셋 경로(collectDataset)를 돌려 비교한다.
// 컨테이너 안에서 postgres 계정으로 실행: node compare.cjs <출력 JSON> . 질의 벡터는 AI 서버 설정의 임베딩 서버로 질의마다 한 번만 만든다.
// 모델 클라이언트는 호출되면 실패하는 가짜다: 세 경로 모두 미리 만든 벡터만 쓴다는 것을 함께 확인한다.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { collectPgvector as oldCollect } from "old-pgvector";
// new-src = git archive HEAD 의 apps/dualcontext/src(build.mjs). 작업 트리의 미커밋 변경을 섞지 않는다.
import { collectPgvector as newCollect } from "new-src/server/collect/pgvector/index.js";
import { collectDataset } from "new-src/server/collect/pgvector/dataset.js";

const outFile = process.argv[2] ?? "/out/legacy-compare.json";
const pool = new pg.Pool({ host: "/var/run/postgresql", user: "postgres", database: "dualcontext", max: 4 });
// settings() 만 답한다(데이터셋 응답의 모델 이름). embed 등 그 밖의 호출은 실패: 미리 만든 벡터만 쓰는지 확인한다.
let embeddingModel = "";
const noModel = new Proxy({}, {
  get: (_target, name) => name === "settings" ? async () => ({ embedding: { model: embeddingModel } }) : () => { throw new Error(`model.${String(name)} must not be called (precomputed vector)`); }
}) as never;

const common = [
  "합병의 법률적 정의가 뭐야?",
  "CVE-2021-44228 영향 받는 버전 알려줘",
  "RTX 4090 메모리 대역폭은?",
  "질문 61 답이 뭐야",
  "코스피가 오늘 하락한 원인",
  "아이 수면 습관 들이는 법",
  "전세 계약 갱신 청구권은 몇 번 쓸 수 있어?",
  "Python asyncio gather 에서 예외 처리"
];

async function embedAll(texts: string[]): Promise<Map<string, number[]>> {
  const { rows } = await pool.query<{ embedding_base_url: string; embedding_model: string }>("select embedding_base_url, embedding_model from ai_server where id = 1");
  const { embedding_base_url: base, embedding_model: model } = rows[0]!;
  embeddingModel = model;
  const vectors = new Map<string, number[]>();
  const unique = [...new Set(texts)];
  for (let i = 0; i < unique.length; i += 16) {
    const batch = unique.slice(i, i + 16);
    const response = await fetch(`${base.replace(/\/$/, "")}/embeddings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, input: batch }) });
    if (!response.ok) throw new Error(`embed ${response.status} ${await response.text()}`);
    const json = (await response.json()) as { data: { index: number; embedding: number[] }[] };
    for (const item of json.data) vectors.set(batch[item.index]!, item.embedding);
  }
  return vectors;
}

const key = (items: { title?: string; text: string; score?: number; match?: string }[]) => JSON.stringify(items.map((m) => [m.title, m.text, m.score, m.match ?? null]));

async function main() {
  const researchers = (await pool.query<{ id: number; name: string; description: string; config: Record<string, unknown> }>("select id, name, description, config from researchers where type = 'pgvector' and config ? 'table' order by id")).rows;
  const datasetOf = new Map((await pool.query<{ id: number; t: string }>("select id, source->>'table' as t from datasets where source->>'kind' = 'table'")).rows.map((r) => [r.t, r.id]));
  const plan: { researcher: (typeof researchers)[number]; queries: { text: string; kind: string }[] }[] = [];
  for (const researcher of researchers) {
    const table = String(researcher.config.table);
    const count = Number((await pool.query(`select count(*) from "${table}"`)).rows[0].count);
    const titles = (await pool.query<{ title: string }>(`select title from "${table}" order by id offset $1 limit 1`, [5])).rows.concat(
      (await pool.query<{ title: string }>(`select title from "${table}" order by id offset $1 limit 1`, [Math.floor(count / 2)])).rows
    );
    const own = titles.map((row, index) => ({ text: row.title.slice(0, 300), kind: index === 0 ? "row-title-5" : "row-title-mid" }));
    plan.push({ researcher, queries: [...own, { text: researcher.description.slice(0, 300), kind: "description" }, ...common.map((text) => ({ text, kind: "common" }))] });
  }
  const vectors = await embedAll(plan.flatMap((p) => p.queries.map((q) => q.text)));
  const detail: unknown[] = [];
  let pairs = 0, identical = 0, oldErrors = 0, newErrors = 0, datasetSameTitles = 0, datasetSameTop1 = 0, datasetPairs = 0, materialsOld = 0, identifierHits = 0;
  for (const { researcher, queries } of plan) {
    for (const query of queries) {
      const vector = vectors.get(query.text)!;
      const old = await oldCollect(pool, noModel, researcher.config, query.text, undefined, vector).catch((e: Error) => ({ error: e.message }));
      const now = await newCollect(pool, noModel, researcher.config, query.text, undefined, vector).catch((e: Error) => ({ error: e.message }));
      pairs += 1;
      const oldOk = Array.isArray(old), newOk = Array.isArray(now);
      if (!oldOk) oldErrors += 1;
      if (!newOk) newErrors += 1;
      const same = oldOk && newOk ? key(old) === key(now) : JSON.stringify(old) === JSON.stringify(now);
      if (same) identical += 1;
      if (oldOk) { materialsOld += old.length; identifierHits += old.filter((m) => m.match === "identifier").length; }
      const datasetId = datasetOf.get(String(researcher.config.table));
      let viaDataset: unknown = null;
      if (datasetId !== undefined && oldOk) {
        const ds = await collectDataset({ pool, model: noModel }, { datasetId, topK: researcher.config.topK ?? 3, minScore: researcher.config.minScore ?? 0.72 }, query.text, undefined, vector).catch((e: Error) => ({ error: e.message }));
        if (Array.isArray(ds)) {
          datasetPairs += 1;
          const a = old.map((m) => m.title).join("\u0001"), b = ds.map((m) => m.title).join("\u0001");
          if (a === b) datasetSameTitles += 1;
          if ((old[0]?.title ?? null) === (ds[0]?.title ?? null)) datasetSameTop1 += 1;
          viaDataset = ds.map((m) => ({ title: m.title, score: m.score, chars: m.text.length, match: m.match ?? null }));
        } else viaDataset = ds;
      }
      detail.push({
        researcher: researcher.id, name: researcher.name, kind: query.kind, query: query.text.slice(0, 80), same,
        old: oldOk ? old.map((m) => ({ title: m.title, score: m.score, chars: m.text.length, match: m.match ?? null })) : old,
        new: same ? "same" : newOk ? now.map((m) => ({ title: m.title, score: m.score, chars: m.text.length, match: m.match ?? null })) : now,
        viaDataset
      });
    }
  }
  const summary = { researchers: researchers.length, uniqueQueries: vectors.size, pairs, identical, oldErrors, newErrors, materialsOld, identifierHits, datasetPairs, datasetSameTitles, datasetSameTop1 };
  writeFileSync(outFile, JSON.stringify({ summary, detail }, null, 2));
  console.log(JSON.stringify(summary));
  await pool.end();
}
main().catch((error) => { console.error(error); process.exit(1); });
