/// <reference types="node" />
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ApiFailure } from "../../client";
import { errorCodeOf, hfErrorCodes, sourceErrorCodes } from "./index";

// 서버 소스에서 코드 목록을 뽑아 화면 목록과 대조한다(화면에 빠진 코드가 있으면 실패).
const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const repo = path.resolve(src, "../../..");
const read = (file: string) => readFileSync(file, "utf8");

/** `export type <name> =` 다음의 문자열 리터럴 합집합. */
function unionOf(source: string, name: string): string[] {
  const match = new RegExp(`export type ${name} =([^;]+);`).exec(source);
  assert.ok(match, `${name} not found`);
  return [...match[1].matchAll(/"([a-z-]+)"/g)].map((item) => item[1]);
}

/** 디렉터리 아래 시험이 아닌 .ts 파일. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [full] : [];
  });
}

test("출처 오류: 서버 SourceErrorCode 와 실제로 던지는 코드가 모두 화면 목록에 있다", () => {
  const declared = unionOf(read(path.join(src, "server/datasets/sources/errors/index.ts")), "SourceErrorCode");
  assert.deepEqual([...declared].sort(), [...sourceErrorCodes].sort());
  const thrown = new Set(sources(path.join(src, "server")).flatMap((file) => [...read(file).matchAll(/new SourceError\("([a-z-]+)"/g)].map((item) => item[1])));
  assert.ok(thrown.size > 0);
  for (const code of thrown) assert.ok((sourceErrorCodes as readonly string[]).includes(code), `missing source code ${code}`);
  // 미리보기 라우터가 직접 쓰는 code 도 같은 목록이다.
  for (const match of read(path.join(src, "server/admin/dataset-sources/index.ts")).matchAll(/code: "([a-z-]+)"/g)) {
    assert.ok((sourceErrorCodes as readonly string[]).includes(match[1]), `missing source code ${match[1]}`);
  }
});

test("허깅페이스 오류: 서버 HfErrorCode 와 관리 라우터의 error 코드가 모두 화면 목록에 있다", () => {
  const declared = unionOf(read(path.join(src, "server/huggingface/errors/index.ts")), "HfErrorCode");
  for (const code of declared) assert.ok((hfErrorCodes as readonly string[]).includes(code), `missing hf code ${code}`);
  const routed = [...read(path.join(src, "server/admin/huggingface/index.ts")).matchAll(/error: "([a-z-]+)"/g)].map((item) => item[1]);
  assert.ok(routed.length > 0);
  for (const code of routed) assert.ok((hfErrorCodes as readonly string[]).includes(code), `missing hf code ${code}`);
});

test("미리보기 경고: 서버가 내는 code 는 도메인 DatasetWarningCode 에 있고, 도메인 코드는 모두 화면 표에 있다", () => {
  const domain = unionOf(read(path.join(repo, "packages/dualcontext_domain/src/common/model/dataset/api.ts")), "DatasetWarningCode");
  const emitted = new Set(sources(path.join(src, "server/datasets")).flatMap((file) => [...read(file).matchAll(/code: "([a-z-]+)"/g)].map((item) => item[1])));
  assert.ok(emitted.size > 0);
  for (const code of emitted) assert.ok(domain.includes(code), `server emits unknown warning ${code}`);
  const table = read(path.join(src, "front/features/datasets/warnings/index.tsx"));
  for (const code of domain) assert.ok(table.includes(`"${code}":`), `missing warning key ${code}`);
});

test("오류 코드 읽기: 본문 code → 본문 error(허깅페이스) → 상태 코드 순", () => {
  assert.deepEqual(errorCodeOf(new ApiFailure(403, { error: "pgdata is not allowed", code: "pgdata" })), { kind: "source", code: "pgdata" });
  assert.deepEqual(errorCodeOf(new ApiFailure(401, { error: "auth-required", message: "x" })), { kind: "hf", code: "auth-required" });
  assert.deepEqual(errorCodeOf(new ApiFailure(413, "Payload Too Large")), { kind: "source", code: "too-large" });
  assert.deepEqual(errorCodeOf(new ApiFailure(415, {})), { kind: "source", code: "unsupported-format" });
  assert.deepEqual(errorCodeOf(new ApiFailure(507, { error: "disk" })), { kind: "source", code: "insufficient-storage" });
  assert.equal(errorCodeOf(new ApiFailure(500, { error: "boom" })), null);
  assert.equal(errorCodeOf(new TypeError("Failed to fetch")), null);
});

test("본문 code 가 상태 코드보다 앞선다(413 이어도 too-many-files)", () => {
  assert.deepEqual(errorCodeOf(new ApiFailure(413, { error: "x", code: "too-many-files" })), { kind: "source", code: "too-many-files" });
});

test("빌드 실패 코드: 도메인 DatasetBuildErrorCode 는 출처 오류 코드를 모두 포함하고, 나머지는 빌드 고유 코드 표에 있다", () => {
  const types = read(path.join(repo, "packages/dualcontext_domain/src/common/model/dataset/types.ts"));
  const build = unionOf(types, "DatasetBuildErrorCode");
  for (const code of sourceErrorCodes) assert.ok(build.includes(code), `build codes miss source code ${code}`);
  const table = read(path.join(src, "front/features/datasets/errors/index.tsx"));
  for (const code of build.filter((item) => !(sourceErrorCodes as readonly string[]).includes(item))) {
    assert.ok(table.includes(`"${code}":`) || table.includes(`  ${code}:`), `missing build error key ${code}`);
  }
});
