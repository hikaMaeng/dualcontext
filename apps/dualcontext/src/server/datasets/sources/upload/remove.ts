// 업로드 지우기(담당 C): 화면의 파일 빼기 · 업로드 삭제(`DELETE /dataset-uploads/:id[/files/:name]`)와 데이터셋 삭제 뒤 정리.
// 데이터셋이 그 uploadId 를 가리키면 지우지 않는다(409 upload-in-use). 참조 검사와 지우기는 uploadId 별 advisory 잠금 안에서 한다
// (같은 업로드를 동시에 지우는 두 요청 · 데이터셋 삭제 정리가 서로 엇갈리지 않게). 저장 중 업로드(`.part`)가 있는 폴더도 지우면 그 업로드가 실패한다:
// 화면은 업로드가 끝난 파일만 지우기 버튼을 보인다.
import { rm, rmdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import type pg from "pg";
import type { DatasetContext } from "../../types.js";
import { SourceError, UploadInUse } from "../errors/index.js";
import { uploadDir } from "./index.js";
import { isSanitized } from "./name.js";

export type UploadUser = { id: number; name: string };

/** 그 업로드를 가리키는 데이터셋(id · 이름). */
async function usersOf(client: pg.PoolClient, uploadId: string): Promise<UploadUser[]> {
  const { rows } = await client.query<UploadUser>("select id, name from datasets where source->>'kind' = 'upload' and source->>'uploadId' = $1 order by id", [uploadId]);
  return rows;
}

/** uploadId 잠금 안에서 fn 을 부른다(트랜잭션 끝에 풀린다). 참조가 있으면 409 upload-in-use. */
async function withUnreferenced<T>(ctx: DatasetContext, uploadId: string, fn: () => Promise<T>): Promise<T> {
  const client = await ctx.pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext('dataset-upload'), hashtext($1))", [uploadId]);
    const users = await usersOf(client, uploadId);
    if (users.length > 0) throw new UploadInUse(users);
    const result = await fn();
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** 업로드 폴더째 지운다. 없으면 removed false(멱등). 데이터셋이 참조하면 409. */
export async function deleteUpload(ctx: DatasetContext, uploadId: string): Promise<{ removed: boolean }> {
  const dir = uploadDir(ctx, uploadId);
  return withUnreferenced(ctx, uploadId, async () => {
    if ((await stat(dir).catch(() => null)) === null) return { removed: false };
    await rm(dir, { recursive: true, force: true });
    return { removed: true };
  });
}

/** 업로드의 파일 하나를 지운다. 마지막 파일이면 폴더도 지운다(빈 업로드를 남기지 않는다). 없으면 removed false. 데이터셋이 참조하면 409. */
export async function deleteUploadFile(ctx: DatasetContext, uploadId: string, name: string): Promise<{ removed: boolean; uploadRemoved: boolean }> {
  const dir = uploadDir(ctx, uploadId);
  if (!isSanitized(name) || name.startsWith(".")) throw new SourceError("invalid-name", 400, `invalid upload file name: ${name}`);
  return withUnreferenced(ctx, uploadId, async () => {
    const removed = await unlink(path.join(dir, name)).then(
      () => true,
      (error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? false : Promise.reject(error))
    );
    // 빈 폴더면 지운다(임시 · 다른 파일이 있으면 ENOTEMPTY 로 남는다).
    const uploadRemoved = await rmdir(dir).then(
      () => true,
      () => false
    );
    return { removed, uploadRemoved };
  });
}

/** 데이터셋을 지운 뒤: 그 업로드를 다른 데이터셋이 가리키지 않으면 지운다. 실패(참조 · 입출력)는 삼키고 false — 24시간 청소가 남은 것을 맡는다. */
export async function cleanupUpload(ctx: DatasetContext, uploadId: string): Promise<boolean> {
  try {
    return (await deleteUpload(ctx, uploadId)).removed;
  } catch {
    return false;
  }
}

