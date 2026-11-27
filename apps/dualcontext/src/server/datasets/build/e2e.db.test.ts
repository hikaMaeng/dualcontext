import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import type pg from "pg";
import { datasetEmbeddingDefaults, type DatasetBuild, type Researcher } from "dualcontext_domain/common";
import { collect } from "../../collect/index.js";
import type { HfClient } from "../../huggingface/index.js";
import { tokenCounter } from "../../tokens/counter/index.js";
import { getBuild, saveDataset } from "../model/index.js";
import { createTestSchema, mockModel, skipWithoutDatabase } from "../testing/index.js";
import type { DatasetContext } from "../types.js";
import { createDatasetBuilder } from "./index.js";

// 실제 출처(업로드 MD) · 실제 청킹(내장 Qwen3.5 토크나이저) · 모의 임베딩 · 진짜 pgvector 로 빌드 → 조사원 수집까지.
// 설계 2단계 인수 기준: 업로드한 MD 로 만든 조사원이 해당 청크를 돌려준다, 모든 청크 ≤ 최대 토큰, 재시작 후 빌드가 이어진다.
let pool: pg.Pool;
let drop: () => Promise<void>;
let dataDir = "";
const uploadId = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
const files: string[] = [];

before(async () => {
  if (skipWithoutDatabase) return;
  ({ pool, drop } = await createTestSchema(`dc_dse2e_${process.pid}`));
  dataDir = await mkdtemp(path.join(os.tmpdir(), "dc-dse2e-"));
  const dir = path.join(dataDir, "datasets", "uploads", uploadId);
  await mkdir(dir, { recursive: true });
  for (let index = 0; index < 24; index += 1) {
    const name = `doc${String(index).padStart(2, "0")}.md`;
    const sections = Array.from({ length: 3 }, (_, section) => `## 절 ${section}\n\n${`문서 ${index} 의 절 ${section} 에 대한 설명 문장입니다. `.repeat(12)}`).join("\n\n");
    // 한 문서에만 찾을 표식(@v: 는 모의 모델이 그 벡터를 쓰게 한다). MRL(앞 8차원)이 영벡터가 되지 않게 앞쪽 차원에 둔다.
    const marker = index === 17 ? "\n\n## 표식\n\n고유 표식 문단 @v:0,0,0,0,0,0,0,1\n" : "";
    await writeFile(path.join(dir, name), `# 문서 ${index}\n\n${sections}${marker}`, "utf8");
    files.push(name);
  }
});
after(async () => {
  if (skipWithoutDatabase) return;
  await drop();
  await rm(dataDir, { recursive: true, force: true });
});

async function waitFinal(datasetId: number, buildId: number): Promise<DatasetBuild> {
  for (let tries = 0; tries < 1200; tries += 1) {
    const build = (await getBuild(pool, datasetId, buildId)) as DatasetBuild;
    if (["ready", "failed", "cancelled"].includes(build.status)) return build;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("build did not finish");
}

test("업로드 MD → 마크다운 청킹(≤ 64 토큰) → 중단 · 재개 → ready → 데이터셋 조사원이 표식 청크를 돌려준다", { skip: skipWithoutDatabase }, async () => {
  const { model, calls } = mockModel({ defaultModel: "ai-default", dims: { "mock-16": 16, "ai-default": 4 }, delayMs: 5 });
  const ctx: DatasetContext = { pool, model, dataDir, hf: {} as HfClient };
  const dataset = await saveDataset(pool, null, {
    name: "업로드 MD",
    source: { kind: "upload", uploadId, files },
    mapping: null,
    chunking: { method: "markdown", maxTokens: 64, overlapTokens: 8, minTokens: 0, headingPrefix: true, stripFrontMatter: true, tokenizer: { kind: "builtin" } },
    embedding: { ...datasetEmbeddingDefaults, model: "mock-16", dimensions: 16, mrlDimensions: 8 }
  });

  // 첫 프로세스: 몇 배치를 커밋한 뒤 종료한다.
  const first = createDatasetBuilder(ctx, { batchChunks: 8, embedBatch: 4 });
  const started = await first.start(dataset.id, {});
  for (let tries = 0; tries < 2000 && ((await getBuild(pool, dataset.id, started.id))?.counts.vectorsStored ?? 0) < 16; tries += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  await first.close();
  const interrupted = (await getBuild(pool, dataset.id, started.id))!;
  assert.ok(!["ready", "failed", "cancelled"].includes(interrupted.status), interrupted.status);
  assert.ok(interrupted.counts.documentsRead > 0 && interrupted.counts.documentsRead < files.length, `read ${interrupted.counts.documentsRead}`);

  const second = createDatasetBuilder(ctx, { batchChunks: 8, embedBatch: 4 });
  await second.resume();
  const build = await waitFinal(dataset.id, started.id);
  await second.close();
  assert.equal(build.status, "ready", build.error ?? "");
  assert.equal(build.counts.documentsRead, files.length);
  assert.equal(build.counts.vectorsStored, build.counts.chunksMade);
  assert.equal(build.revision?.kind, "files");
  assert.equal(build.revision?.kind === "files" ? build.revision.files.length : 0, files.length);
  const table = build.table as string;
  const stats = (await pool.query<{ n: number; max: number; dup: number }>(
    `select count(*)::int as n, max(token_count)::int as max, (select count(*)::int from (select 1 from "${table}" group by doc_id, chunk_index having count(*) > 1) d) as dup from "${table}"`
  )).rows[0]!;
  assert.equal(stats.n, build.counts.chunksMade);
  assert.equal(stats.dup, 0);
  assert.ok(stats.max <= 64, `max token_count ${stats.max}`);
  // 저장된 본문을 내장 토크나이저로 다시 세어도 64 이하(청크 기록값만 믿지 않는다).
  const bodies = (await pool.query<{ body: string }>(`select body from "${table}"`)).rows;
  const counter = tokenCounter();
  assert.ok(bodies.every((row) => counter.count(row.body) <= 64), "a stored chunk exceeds 64 tokens");
  // 재개는 커밋된 청크를 다시 임베딩하지 않았다: 임베딩한 글 수 ≤ 청크 수 + 중단 때 버린 한 배치(≤ 8 + 문서 하나 몫).
  assert.ok(calls.texts.length <= build.counts.chunksMade + 40, `embedded ${calls.texts.length} for ${build.counts.chunksMade} chunks`);

  const researcher: Researcher = {
    id: 1, name: "업로드 조사원", description: "", keywords: [], enabled: true, type: "pgvector",
    config: { datasetId: dataset.id, topK: 3 }, procedureIds: [], defaultProcedureId: null, groupId: 1
  };
  const materials = await collect(pool, model, dataDir, researcher, "@v:0,0,0,0,0,0,0,1 고유 표식");
  assert.match(materials[0]!.text, /고유 표식 문단/);
  assert.match(materials[0]!.title, /17/);
  assert.ok((materials[0]!.score ?? 0) > 0.99);
});
