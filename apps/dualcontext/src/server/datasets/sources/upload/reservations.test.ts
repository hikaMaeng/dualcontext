import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";
import type { DatasetContext } from "../../types.js";
import { freeBytes } from "../disk/index.js";
import { SourceError, UploadsBusy } from "../errors/index.js";
import { saveUpload, uploadsRoot } from "./index.js";
import { activeUploads, maxConcurrentUploads, outstandingBytes } from "./reservations.js";

async function context() {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "dsc-upr-"));
  const ctx = { pool: { query: async () => ({ rows: [] }) }, dataDir } as unknown as DatasetContext;
  return { ctx, dataDir, done: () => rm(dataDir, { recursive: true, force: true }) };
}

/** 저장이 진행 중(본문이 아직 끝나지 않음)이 될 때까지 기다린다. */
const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(check());
};

test("동시 업로드: 상한을 넘는 업로드는 429(too-many-uploads), 끝나면 자리가 풀린다", async () => {
  const { ctx, done } = await context();
  try {
    const slow = new PassThrough();
    const first = saveUpload(ctx, { name: "a.md", body: slow, maxBytes: 1000, maxConcurrent: 1 });
    await until(() => slow.readableFlowing === true);
    await assert.rejects(saveUpload(ctx, { name: "b.md", body: Readable.from(["x"]), maxBytes: 1000, maxConcurrent: 1 }), (error: unknown) => error instanceof UploadsBusy && error.status === 429 && error.code === "too-many-uploads");
    slow.end("본문");
    await first;
    assert.equal(activeUploads(), 0);
    assert.equal((await saveUpload(ctx, { name: "b.md", body: Readable.from(["x"]), maxBytes: 1000, maxConcurrent: 1 })).file.size, 1);
  } finally {
    await done();
  }
});

test("동시 업로드: 다른 업로드가 아직 쓰지 않은 예약 바이트를 내 필요량에 더해 디스크를 검사한다(507)", async () => {
  const { ctx, done } = await context();
  try {
    await mkdir(uploadsRoot(ctx.dataDir), { recursive: true });
    const free = await freeBytes(uploadsRoot(ctx.dataDir));
    const big = 64 * 1024 * 1024;
    // 첫 업로드: big + 여유 = free − big/2 ≤ free 라 통과. 두 번째: big(남의 예약) + big + 여유 = free + big/2 > free 라 거부.
    // 예약을 세지 않으면 두 번째도 big + 여유 ≤ free 로 통과한다(그때의 버그 모양).
    const reserve = free - big - big / 2;
    const slow = new PassThrough();
    const first = saveUpload(ctx, { name: "a.md", body: slow, maxBytes: big, expectedBytes: big, reserveBytes: reserve, maxConcurrent: 4 });
    // 디스크 검사를 지나 본문을 흘리기 시작할 때까지 기다린다(자리만 잡은 상태에서 두 번째를 넣으면 첫 번째의 검사가 두 번째 예약을 본다).
    await until(() => slow.readableFlowing === true);
    assert.equal(outstandingBytes(), big);
    await assert.rejects(saveUpload(ctx, { name: "b.md", body: Readable.from(["x"]), maxBytes: big, expectedBytes: big, reserveBytes: reserve, maxConcurrent: 4 }), (error: unknown) => error instanceof SourceError && error.status === 507);
    slow.destroy(new Error("client went away"));
    await assert.rejects(first);
    assert.equal(activeUploads(), 0, "실패한 업로드도 자리를 푼다");
  } finally {
    await done();
  }
});

test("동시 업로드 상한: 기본 4, 환경 변수 1~64", () => {
  assert.equal(maxConcurrentUploads({}), 4);
  assert.equal(maxConcurrentUploads({ DUALCONTEXT_UPLOAD_CONCURRENCY: "2" }), 2);
  assert.equal(maxConcurrentUploads({ DUALCONTEXT_UPLOAD_CONCURRENCY: "0" }), 4);
  assert.equal(maxConcurrentUploads({ DUALCONTEXT_UPLOAD_CONCURRENCY: "x" }), 4);
});
