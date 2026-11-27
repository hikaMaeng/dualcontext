// 실제 DB 시험: DUALCONTEXT_TEST_DATABASE_URL(일회용 pgvector 컨테이너)이 있을 때만 돈다.
// 012 스키마를 적용하고(멱등) datasets 에 시험 행 하나를 넣었다 지운다.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import pg from "pg";
import type { DatasetContext } from "../../types.js";
import { sweepUploads, uploadsRoot } from "./index.js";

const url = process.env.DUALCONTEXT_TEST_DATABASE_URL;

test("업로드 청소(실제 DB · 012 스키마): datasets.source 의 uploadId 참조를 읽어 참조된 업로드는 남긴다", { skip: url ? false : "DUALCONTEXT_TEST_DATABASE_URL 없음(일회용 pgvector 컨테이너로 실행)" }, async () => {
  const pool = new pg.Pool({ connectionString: url });
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dsc-up-db-"));
  try {
    await pool.query(await readFile(new URL("../../../../../docker/initdb/012_user_datasets.sql", import.meta.url), "utf8"));
    const kept = "d".repeat(32);
    const gone = "e".repeat(32);
    await pool.query("delete from datasets where name = 'sweep-test'");
    await pool.query(`insert into datasets (name, source, chunking, embedding) values ('sweep-test', $1, '{}', '{}')`, [JSON.stringify({ kind: "upload", uploadId: kept, files: [] })]);
    const old = new Date(Date.now() - 48 * 3600 * 1000);
    for (const id of [kept, gone]) {
      await mkdir(path.join(uploadsRoot(dataDir), id), { recursive: true });
      await writeFile(path.join(uploadsRoot(dataDir), id, "f.md"), "x");
      await utimes(path.join(uploadsRoot(dataDir), id, "f.md"), old, old);
      await utimes(path.join(uploadsRoot(dataDir), id), old, old);
    }
    assert.deepEqual(await sweepUploads({ pool, dataDir } as unknown as DatasetContext), [gone]);
    assert.deepEqual(await readdir(uploadsRoot(dataDir)), [kept]);
  } finally {
    await pool.query("delete from datasets where name = 'sweep-test'").catch(() => undefined);
    await pool.end();
    await rm(dataDir, { recursive: true, force: true });
  }
});
