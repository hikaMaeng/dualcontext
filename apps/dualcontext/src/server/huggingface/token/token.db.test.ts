// 진짜 PostgreSQL 이 필요한 시험. DUALCONTEXT_TEST_DATABASE_URL 이 있을 때만 돈다.
// 이 실행만의 스키마를 만들어 그 안에 hf_settings(initdb 012 와 같은 정의)를 두고 끝나면 스키마째 지운다(기존 hf_settings 는 건드리지 않는다).
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import pg from "pg";
import { readHfSettings, readHfToken, writeHfSettings } from "./index.js";

const url = process.env.DUALCONTEXT_TEST_DATABASE_URL;
const skip = url ? false : "DUALCONTEXT_TEST_DATABASE_URL 이 없어 건너뜀";

describe("hf_settings 저장", { skip }, () => {
  let pool: pg.Pool;
  const schema = `hf_token_test_${process.pid}`;
  before(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`create schema ${schema}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
    await pool.query("create table hf_settings (id integer primary key check (id = 1), token text not null default '', updated_at timestamptz)");
    await pool.query("insert into hf_settings (id) values (1)");
  });
  after(async () => {
    await pool.query(`drop schema ${schema} cascade`);
    await pool.end();
  });

  it("처음에는 없음, 저장 · 유지 · 지우기", async () => {
    assert.deepEqual(await readHfSettings(pool), { hasToken: false, updatedAt: null });
    const saved = await writeHfSettings(pool, { token: "  hf_dbTestToken123456  " });
    assert.equal(saved.hasToken, true);
    assert.ok(saved.updatedAt && !Number.isNaN(Date.parse(saved.updatedAt)));
    assert.ok(!JSON.stringify(saved).includes("hf_dbTestToken123456"), "보기에 토큰 없음");
    assert.equal(await readHfToken(pool), "hf_dbTestToken123456", "앞뒤 공백 제거");
    assert.deepEqual(await writeHfSettings(pool, { token: "" }), saved, "빈 토큰은 유지(시각도 그대로)");
    const cleared = await writeHfSettings(pool, { clear: true, token: "hf_ignoredToken12345" });
    assert.equal(cleared.hasToken, false);
    assert.equal(await readHfToken(pool), "");
  });

  it("행이 없어도 저장하면 만든다", async () => {
    await pool.query("delete from hf_settings");
    assert.deepEqual(await readHfSettings(pool), { hasToken: false, updatedAt: null });
    assert.equal(await readHfToken(pool), "");
    assert.equal((await writeHfSettings(pool, { token: "hf_again1234567890" })).hasToken, true);
  });
});
