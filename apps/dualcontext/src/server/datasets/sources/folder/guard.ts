// 볼륨 경로 검사(폴더 출처 · 폴더 목록 공용). collect/folder 의 resolveVolumeFolder 와 같은 규칙(볼륨 안 · pgdata 거부)에
// 실제 경로(realpath) 검사를 더한다: 심볼릭 링크 · 정션이 볼륨 밖이나 pgdata 를 가리키면 막는다. 경로는 호스트 OS 의 path 규칙을 따른다
// (서버는 리눅스 컨테이너, 시험은 윈도우에서도 돈다).
import { realpath } from "node:fs/promises";
import path from "node:path";
import { SourceError } from "../errors/index.js";

export type VolumeGuard = { dataDir: string; realRoot: string; realPgdata: string | null };

export async function volumeGuard(dataDir: string): Promise<VolumeGuard> {
  const realRoot = await realpath(dataDir);
  const realPgdata = await realpath(path.join(realRoot, "pgdata")).catch(() => null);
  return { dataDir, realRoot, realPgdata };
}

function within(parent: string, child: string): string | null {
  const inside = path.relative(parent, child);
  if (inside === "") return "";
  if (inside.startsWith("..") || path.isAbsolute(inside)) return null;
  return inside;
}

const isPgdataSegment = (inside: string) => inside.split(path.sep)[0]?.toLowerCase() === "pgdata";

/** 실제 경로가 볼륨 안이고 pgdata(링크로 옮겨진 pgdata 포함)가 아닌가. */
export function allowedReal(guard: VolumeGuard, real: string): boolean {
  const inside = within(guard.realRoot, real);
  if (inside === null || isPgdataSegment(inside)) return false;
  return guard.realPgdata === null || within(guard.realPgdata, real) === null;
}

/**
 * 사용자가 준 볼륨 상대 경로를 글자 그대로 검사해 절대 경로로 바꾼다(아직 디스크를 보지 않는다).
 * 절대 경로 · `..` 로 볼륨 밖 · pgdata · NUL 은 거부. allowRoot 가 아니면 빈 경로(볼륨 최상위)도 거부.
 */
export function lexicalPath(guard: VolumeGuard, relative: unknown, allowRoot: boolean): { absolute: string; display: string } {
  if (typeof relative !== "string" || relative.includes("\u0000")) throw new SourceError("invalid-path", 400, "folder path must be a string");
  const trimmed = relative.trim().replace(/\\/g, "/").replace(/^\.\/+/, "");
  if (trimmed === "" || trimmed === ".") {
    if (!allowRoot) throw new SourceError("invalid-path", 400, "folder path is empty");
    return { absolute: guard.dataDir, display: "" };
  }
  if (trimmed.startsWith("/") || path.isAbsolute(trimmed) || /^[a-z]:/i.test(trimmed)) throw new SourceError("invalid-path", 400, "folder path must be relative to the data volume");
  const absolute = path.resolve(guard.dataDir, trimmed);
  const inside = within(guard.dataDir, absolute);
  if (inside === null) throw new SourceError("outside-volume", 400, "folder must be inside the volume");
  if (inside === "" && !allowRoot) throw new SourceError("invalid-path", 400, "folder path is empty");
  if (isPgdataSegment(inside)) throw new SourceError("pgdata", 403, "pgdata is the database's own folder");
  return { absolute, display: inside.split(path.sep).join("/") };
}

/** 디스크의 실제 경로를 구해 검사한다. 없으면 404, 볼륨 밖 · pgdata 면 400 · 403. */
export async function realChecked(guard: VolumeGuard, absolute: string): Promise<string> {
  let real: string;
  try {
    real = await realpath(absolute);
  } catch {
    throw new SourceError("not-found", 404, "folder does not exist");
  }
  if (allowedReal(guard, real)) return real;
  const inside = within(guard.realRoot, real);
  if (inside !== null) throw new SourceError("pgdata", 403, "pgdata is the database's own folder");
  throw new SourceError("outside-volume", 400, "path resolves outside the volume");
}
