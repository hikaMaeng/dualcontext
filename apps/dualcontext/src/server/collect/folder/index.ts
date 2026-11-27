import { constants } from "node:fs";
import { open, readdir, realpath } from "node:fs/promises";
// 경로 규칙은 데이터셋 폴더 출처의 관문(datasets/sources/folder/guard)과 같다: 호스트 OS 의 path(서버는 리눅스 컨테이너)를 쓰고,
// 글자 검사(볼륨 안 · pgdata 거부) 뒤 실제 경로(realpath)를 다시 검사해 심볼릭 링크 · 정션으로 볼륨 밖이나 pgdata 를 읽지 못하게 한다.
import path from "node:path";
import type pg from "pg";
import type { Material } from "dualcontext_domain/common";
import { allowedReal, lexicalPath, realChecked, volumeGuard, type VolumeGuard } from "../../datasets/sources/folder/guard.js";
import { raceAbort, throwIfAborted } from "../abort/index.js";
import { withStatementTimeout } from "../timeout/index.js";
import { budgetFor, type ByteBudget } from "./budget.js";

export const textExtensions = new Set([".txt", ".md", ".markdown", ".csv", ".log"]);
export const maxFiles = 300;
const maxBytes = 1_000_000;

/** 숨김 경로(점으로 시작하는 이름: .git · .env · .ssh 등)는 탐색하지 않는다(폴더 조사원 · 프로필 표본 · 데이터셋 폴더 출처 공통). */
export const isHidden = (name: string): boolean => name.startsWith(".");

/**
 * 볼륨 안의 폴더 경로를 검사하고 실제 경로로 바꾼다. 볼륨 밖으로 나가는 경로(..) · 절대 경로 · 빈 경로 · 데이터베이스 자신의 폴더(pgdata)는 거부하고,
 * 링크를 따라간 실제 경로가 볼륨 밖이거나 pgdata 여도 거부한다(SourceError: outside-volume · pgdata · invalid-path, 없으면 not-found).
 */
export async function openVolumeFolder(dataDir: string, relative: unknown): Promise<{ guard: VolumeGuard; root: string }> {
  const guard = await volumeGuard(dataDir);
  const { absolute } = lexicalPath(guard, relative, false);
  return { guard, root: await realChecked(guard, absolute) };
}

/** 텍스트 파일 목록(실제 경로 root 아래, 스택 순). 숨김 이름은 건너뛴다. 링크 항목(Dirent 가 디렉터리도 일반 파일도 아님)은 따라가지 않는다. */
export async function listTextFiles(root: string, signal?: AbortSignal): Promise<string[]> {
  const found: string[] = [];
  const stack = [root];
  while (stack.length > 0 && found.length < maxFiles) {
    throwIfAborted(signal);
    const current = stack.pop() as string;
    for (const entry of await readdir(current, { withFileTypes: true })) {
      if (isHidden(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && textExtensions.has(path.extname(entry.name).toLowerCase())) found.push(full);
    }
  }
  return found.slice(0, maxFiles);
}

/**
 * 파일 하나를 연다: 열기 직전 실제 경로가 목록의 경로와 같고 볼륨 안인지 다시 보고(목록 뒤 링크로 바꿔치기 차단), 마지막 조각이 링크면
 * 열지 않는다(O_NOFOLLOW, 리눅스). 크기를 accept 가 거절하면 읽지 않는다. 막히면 null. 읽는 바이트는 maxRead 까지.
 */
export async function readGuarded(guard: VolumeGuard, file: string, maxRead: number, accept: (size: number) => boolean = () => true): Promise<{ text: string; size: number } | null> {
  const real = await realpath(file).catch(() => null);
  if (real === null || real !== file || !allowedReal(guard, real)) return null;
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
  if (handle === null) return null;
  try {
    const info = await handle.stat();
    if (!info.isFile() || !accept(info.size)) return null;
    const length = Math.min(info.size, maxRead);
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const { bytesRead } = await handle.read(buffer, read, length - read, read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    return { text: buffer.subarray(0, read).toString("utf8"), size: info.size };
  } finally {
    await handle.close();
  }
}

/**
 * 파일을 읽는다. 파일 사이마다 취소를 확인하고, 실행 단위 총 바이트 예산(`budget`)이 남은 만큼만 읽는다:
 * 예산보다 큰 파일은 건너뛰고(작은 파일은 계속 읽는다) 읽은 바이트는 예산에서 뺀다. 파일 하나는 1MB 이하만 읽는다.
 */
async function readBodies(guard: VolumeGuard, root: string, files: string[], budget: ByteBudget, signal: AbortSignal | undefined): Promise<{ names: string[]; bodies: string[] }> {
  const names: string[] = [];
  const bodies: string[] = [];
  for (const file of files) {
    throwIfAborted(signal);
    const read = await readGuarded(guard, file, maxBytes, (size) => size <= maxBytes && size <= budget.remaining);
    if (read === null) continue;
    budget.remaining -= read.size;
    names.push(path.relative(root, file).split(path.sep).join("/"));
    bodies.push(read.text);
  }
  return { names, bodies };
}

/**
 * 폴더 조사원: 지정한 볼륨 폴더 안의 텍스트 파일 전체를 검색 대상으로 삼는다.
 * 파일은 질의 때마다 읽고(한 실행의 폴더 조사원들이 합쳐 20MB 까지), 순위는 데이터베이스의 한국어 전문 검색으로 매긴다.
 * 검색 쿼리는 체크아웃한 연결의 `SET LOCAL statement_timeout`(30초) 안에서 돈다. `signal` 은 이 실행의 취소 신호다.
 */
export async function collectFolder(pool: pg.Pool, dataDir: string, config: Record<string, unknown>, query: string, signal?: AbortSignal): Promise<Material[]> {
  const { guard, root } = await openVolumeFolder(dataDir, config.path);
  const topK = Number(config.topK ?? 3);
  const { names, bodies } = await readBodies(guard, root, await listTextFiles(root, signal), budgetFor(signal), signal);
  if (names.length === 0) return [];
  throwIfAborted(signal);

  const { rows } = await raceAbort(
    withStatementTimeout(pool, (client) =>
      client.query<Material>(
        `with q as (select replace(plainto_tsquery('korean', $1)::text, '&', '|')::tsquery as tsq),
          f as (select * from unnest($2::text[], $3::text[]) as t(name, body))
     select f.name as title,
            ts_headline('korean', f.body, q.tsq, 'MaxWords=60, MinWords=20, MaxFragments=2') as text
       from f, q
      where to_tsvector('korean', f.body) @@ q.tsq
      order by ts_rank(to_tsvector('korean', f.body), q.tsq) desc
      limit $4`,
        [query, names, bodies, topK]
      )
    ),
    signal
  );
  return rows;
}
