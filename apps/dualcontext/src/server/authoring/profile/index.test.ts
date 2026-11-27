import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { ResearcherDraft } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import { keyOf } from "../../collect/codebase/build.js";
import type { CodebaseConfig } from "../../collect/codebase/config/index.js";
import type { CodeIndex } from "../../collect/codebase/model/index.js";
import { indexPath } from "../../collect/codebase/store/index.js";
import { DatasetNotReady } from "../../datasets/search/index.js";
import { LegacyTableRejected } from "../../datasets/sources/table/guard.js";
import type { DatasetContext } from "../../datasets/types.js";
import type { ModelClient } from "../../model/index.js";
import { AuthoringModelFormatError } from "../quote/index.js";
import { profileDraft } from "./index.js";

const draft = (type: Pick<ResearcherDraft, "type">["type"], config: Record<string, unknown>, id: number | null = 5): ResearcherDraft => ({
  id, name: "자료", description: "", keywords: [], type, config, groupId: 1, enabled: true, router: null
});

/** 프롬프트를 모으고, 첫 번호표 두 개를 근거로 단 주제와 근거 없는 주제 · 없는 번호표 주제를 돌려주는 모의 모델. */
function setup(options: { pool?: (sql: string, params: unknown[]) => unknown[]; dataDir?: string; answer?: string } = {}) {
  const prompts: string[] = [];
  const sqls: string[] = [];
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      sqls.push(sql);
      return { rows: options.pool?.(sql, params) ?? [] };
    }
  };
  const model = {
    chat: async (prompt: string) => {
      prompts.push(prompt);
      return options.answer ?? '{"topics":[{"label":"주제 가","evidence":["S1","S2"]},{"label":"근거 없음","evidence":[]},{"label":"지어낸 근거","evidence":["S99"]}]}';
    }
  } as unknown as ModelClient;
  const deps = { pool, model, dataDir: options.dataDir ?? "/nowhere" } as unknown as Deps;
  const datasets = { pool, model, dataDir: options.dataDir ?? "/nowhere", hf: undefined } as unknown as DatasetContext;
  return { deps, datasets, prompts, sqls };
}

test("웹 검색: 데이터가 없는 타입이라 unsupported-type 으로 건너뛰고 모델을 부르지 않는다", async () => {
  const { deps, datasets, prompts } = setup();
  const profile = await profileDraft(deps, datasets, draft("duckduckgo", { topK: 5 }), 10);
  assert.equal(profile.skipped, "unsupported-type");
  assert.equal(profile.source, "none");
  assert.equal(prompts.length, 0);
});

test("벡터 데이터(데이터셋): 청크 표본 · 근거 ref = 청크 id, 근거 없는 · 지어낸 주제는 버린다", async () => {
  const { deps, datasets, prompts } = setup();
  const chunks = [
    { id: 101, docId: "a", title: "CVE-2024-1234 공지", body: "2024-03-05 발표. OpenSSL 취약점 패치 안내" },
    { id: 102, docId: "b", title: "패치 노트", body: "OpenSSL 3.2 업데이트, 2024년 7월 배포" }
  ];
  const profile = await profileDraft(deps, datasets, draft("pgvector", { datasetId: 3, topK: 5 }), 10, { sampleChunks: async (_ctx, id, n) => (id === 3 && n === 10 ? chunks : []) });
  assert.equal(profile.source, "chunks");
  assert.equal(profile.skipped, null);
  assert.deepEqual(profile.samples.map((sample) => [sample.kind, sample.ref]), [["chunk", "101"], ["chunk", "102"]]);
  assert.deepEqual(profile.topics.map((topic) => [topic.label, topic.evidence.map((item) => item.ref)]), [["주제 가", ["101", "102"]]]);
  assert.ok(profile.terms.some((term) => term.term === "OpenSSL" && term.count === 2), "식별자 표기를 보존해 센다");
  assert.deepEqual(profile.period, { from: "2024-03-05", to: "2024-07" });
  assert.equal(profile.languages[0]?.code, "ko");
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0]?.includes('S1: "CVE-2024-1234'), "표본은 번호표 붙은 인용 줄로 실린다");
});

test("벡터 데이터(데이터셋): 활성 빌드가 없으면 no-data", async () => {
  const { deps, datasets, prompts } = setup();
  const profile = await profileDraft(deps, datasets, draft("pgvector", { datasetId: 3 }), 10, { sampleChunks: async () => Promise.reject(new DatasetNotReady("no build")) });
  assert.equal(profile.skipped, "no-data");
  assert.equal(prompts.length, 0);
});

test("벡터 데이터(옛 테이블): 고정 형태 확인 뒤 테이블 행 표본, 근거 ref = 테이블:id, 식별자가 아닌 이름은 거부", async () => {
  const { deps, datasets, sqls } = setup({
    pool: (sql) => (sql.includes("pg_class") ? [{ table: "ds_posts", dimensions: 768, mrl: null }] : sql.includes('"public"."ds_posts"') ? [{ title: "질문 61", text: "파이썬 정렬 방법", ref: "61" }] : [])
  });
  const profile = await profileDraft(deps, datasets, draft("pgvector", { table: "ds_posts", vectorColumn: "embedding", textColumn: "body", titleColumn: "title", idColumn: "source_id" }), 5);
  assert.deepEqual(profile.samples.map((sample) => sample.ref), ["ds_posts:61"]);
  assert.ok(sqls[0]?.includes("pg_class"), "표본 SQL 앞에 고정 형태 확인이 나간다");
  assert.ok(sqls.some((sql) => sql.includes('"source_id"::text as ref')));
  await assert.rejects(profileDraft(deps, datasets, draft("pgvector", { table: "x; drop table y", textColumn: "body" }), 5), /table must match/);
});

test("벡터 데이터(옛 테이블): 서비스 테이블 · 고정 형태 밖 컬럼 · 고정 형태가 아닌 테이블은 SQL 없이 또는 확인 단계에서 거부하고 비밀이 응답 · 프롬프트에 없다", async () => {
  const secret = "hf_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  // 서비스 테이블을 읽는 SQL 이면 비밀 행을 주는 풀(재현 r1 과 같은 모양).
  const { deps, datasets, sqls, prompts } = setup({ pool: (sql) => (/hf_settings|ai_server/.test(sql) ? [{ title: "", text: secret, ref: "(0,1)" }] : []) });
  for (const config of [
    { table: "hf_settings", textColumn: "token" },
    { table: "hf_settings", textColumn: "body" },
    { table: "ai_server", textColumn: "body" },
    { table: "AI_SERVER", textColumn: "body" },
    { table: "ds_u1_b2", textColumn: "body" }
  ]) {
    await assert.rejects(profileDraft(deps, datasets, draft("pgvector", config), 5), (error: unknown) => error instanceof LegacyTableRejected || /must match/.test(String(error)), JSON.stringify(config));
  }
  await assert.rejects(profileDraft(deps, datasets, draft("pgvector", { table: "ds_posts", textColumn: "token" }), 5), LegacyTableRejected);
  assert.equal(sqls.length, 0, "이름 · 컬럼 규칙에서 막히면 SQL 이 나가지 않는다");
  assert.equal(prompts.length, 0);

  // 고정 형태가 아닌(카탈로그 확인 실패) 테이블: 존재하면 거부, 없으면 no-data. 행을 읽는 SQL 은 나가지 않는다.
  const exists = setup({ pool: (sql) => (sql.includes("to_regclass") ? [{ found: true }] : sql.includes("from \"public\"") ? [{ title: "", text: secret, ref: "x" }] : []) });
  await assert.rejects(profileDraft(exists.deps, exists.datasets, draft("pgvector", { table: "users_private", textColumn: "body" }), 5), LegacyTableRejected);
  assert.ok(!exists.sqls.some((sql) => sql.includes('from "public"."users_private"')));
  const missing = setup();
  assert.equal((await profileDraft(missing.deps, missing.datasets, draft("pgvector", { table: "ds_later", textColumn: "body" }), 5)).skipped, "no-data");
});

test("크롤: 페이지 제목과 장(제목 줄)이 근거, 새 초안(id 없음)은 크롤 캐시가 없어 no-data", async () => {
  const { deps, datasets } = setup({
    pool: (sql) =>
      sql.includes("crawl_chunks")
        ? [{ url: "https://docs.example/a", title: "설치 안내", idx: 0, text: "# 설치\n## 요구 사항\n본문" }]
        : [{ title: "설치 안내", url: "https://docs.example/a" }, { title: "", url: "https://docs.example/b" }]
  });
  const profile = await profileDraft(deps, datasets, draft("crawler", {}), 5);
  assert.equal(profile.source, "titles");
  assert.deepEqual(profile.samples[0], { kind: "title", ref: "https://docs.example/a#0", excerpt: "설치 안내 › 설치 › 요구 사항" });
  assert.deepEqual(profile.titles, ["설치 안내", "https://docs.example/b"]);
  const fresh = await profileDraft(deps, datasets, draft("crawler", {}, null), 5);
  assert.equal(fresh.skipped, "no-data");
});

// 폴더 경로 관문(collect/folder → datasets/sources/folder/guard)은 호스트 OS 의 path 를 써서 윈도우 호스트에서도 돈다.
test("폴더: 파일 상대 경로와 첫 제목 줄이 근거, 숨김 경로는 빼고, 폴더가 없으면 no-data", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "dc-profile-folder-"));
  try {
    await mkdir(path.join(dataDir, "docs", "sub"), { recursive: true });
    await writeFile(path.join(dataDir, "docs", "a.md"), "# 휴가 규정\n연차는 15일");
    await writeFile(path.join(dataDir, "docs", "sub", "b.txt"), "\n출장비 정산 기준\n...");
    await writeFile(path.join(dataDir, "docs", "image.png"), "x");
    await mkdir(path.join(dataDir, "docs", ".git"), { recursive: true });
    await writeFile(path.join(dataDir, "docs", ".git", "secret.md"), "# 숨김");
    await writeFile(path.join(dataDir, "docs", ".env.txt"), "TOKEN=x");
    const { deps, datasets } = setup({ dataDir });
    const profile = await profileDraft(deps, datasets, draft("folder", { path: "docs" }), 5);
    assert.equal(profile.source, "titles");
    assert.deepEqual(profile.samples.map((sample) => [sample.ref, sample.excerpt]), [["a.md", "a.md — 휴가 규정"], ["sub/b.txt", "sub/b.txt — 출장비 정산 기준"]]);
    assert.equal((await profileDraft(deps, datasets, draft("folder", { path: "missing" }), 5)).skipped, "no-data");
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("코드베이스: 만들어진 인덱스의 README 와 심볼이 근거, 인덱스가 없으면 만들지 않고 no-data", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "dc-profile-code-"));
  try {
    const config = { source: "directory", path: "repo" } as const;
    const index: CodeIndex = {
      version: 1, builtAt: new Date().toISOString(), source: { kind: "directory", label: "repo" },
      stats: { files: 2, symbols: 2, callEdges: 0, importEdges: 0, skippedFiles: 0, truncated: false },
      files: [{ path: "README.md", language: "doc", lines: 3, imports: [] }, { path: "src/route.ts", language: "js", lines: 10, imports: [] }],
      symbols: [
        { id: 0, file: 0, name: "README.md", kind: "doc", line: 1, endLine: 3, snippet: "# Router\n질의를 조사원에게 보낸다", calls: [], calledBy: [] },
        { id: 1, file: 1, name: "selectResearchers", kind: "function", line: 1, endLine: 9, snippet: "export function selectResearchers() {}", calls: [], calledBy: [] }
      ]
    };
    const { deps, datasets } = setup({ dataDir });
    assert.equal((await profileDraft(deps, datasets, draft("codebase", config), 4)).skipped, "no-data");
    const file = indexPath(dataDir, keyOf({ ...config, projects: false } as CodebaseConfig));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(index));
    const profile = await profileDraft(deps, datasets, draft("codebase", config), 4);
    assert.equal(profile.source, "symbols");
    assert.deepEqual(profile.samples.map((sample) => [sample.kind, sample.ref]), [["readme", "README.md"], ["symbol", "src/route.ts#selectResearchers"]]);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("모델 응답 형식 오류는 AuthoringModelFormatError 로 올린다(빈 주제로 숨기지 않는다)", async () => {
  const { deps, datasets } = setup({ answer: "주제를 정리하면 다음과 같습니다." });
  await assert.rejects(profileDraft(deps, datasets, draft("pgvector", { datasetId: 1 }), 3, { sampleChunks: async () => [{ id: 1, docId: "a", title: "t", body: "b" }] }), AuthoringModelFormatError);
});
