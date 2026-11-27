import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isServiceTable, serviceTables } from "./service-tables.js";

const initdb = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../docker/initdb");

test("서비스 테이블 목록은 initdb 의 CREATE TABLE 전부(자료 테이블 ds_* 제외)와 같다", () => {
  const created = new Set<string>();
  for (const file of readdirSync(initdb).filter((name) => name.endsWith(".sql"))) {
    for (const match of readFileSync(path.join(initdb, file), "utf8").matchAll(/create\s+table\s+if\s+not\s+exists\s+"?([a-z_][a-z0-9_]*)/gi)) {
      const name = (match[1] as string).toLowerCase();
      if (!name.startsWith("ds_")) created.add(name);
    }
  }
  assert.ok(created.size > 0, "initdb 에서 테이블을 하나도 찾지 못했다");
  assert.deepEqual([...created].sort(), [...serviceTables].sort());
});

test("서비스 테이블 판정은 대소문자를 무시하고 자료 테이블은 해당하지 않는다", () => {
  assert.equal(isServiceTable("hf_settings"), true);
  assert.equal(isServiceTable("AI_SERVER"), true);
  assert.equal(isServiceTable("ds_legal_terms"), false);
});
