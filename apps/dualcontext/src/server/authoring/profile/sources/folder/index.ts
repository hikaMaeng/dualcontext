// 폴더 출처: 볼륨 폴더의 파일 제목(상대 경로)과 문서 첫 제목 줄 · 앞부분. 근거 kind = title, ref = 폴더 기준 상대 경로.
// 수집기(collect/folder)와 같은 경로 관문(실제 경로 검사 = datasets/sources/folder/guard) · 확장자 · 파일 수 상한 · 숨김 경로 제외를 쓴다.
// 파일은 앞부분(headBytes)만 읽고, 열기 직전 실제 경로를 다시 검사한다(링크 바꿔치기 차단).
import path from "node:path";
import { listTextFiles, openVolumeFolder, readGuarded } from "../../../../collect/folder/index.js";
import { SourceError } from "../../../../datasets/sources/errors/index.js";
import { clip, excerptChars } from "../../../quote/index.js";
import { evenly, noData, type SampleSet } from "../types.js";

/** 파일당 읽는 앞부분(바이트). */
const headBytes = 4096;
const maxTitles = 50;

export async function sampleFolder(dataDir: string, config: Record<string, unknown>, n: number): Promise<SampleSet> {
  let opened: Awaited<ReturnType<typeof openVolumeFolder>>;
  try {
    opened = await openVolumeFolder(dataDir, config.path);
  } catch (error) {
    // 폴더가 아직 없으면 표본이 없다. 볼륨 밖 · pgdata · 잘못된 경로는 그대로 오류.
    if ((error instanceof SourceError && error.code === "not-found") || (error as { code?: string }).code === "ENOENT") return noData("titles");
    throw error;
  }
  const { guard, root } = opened;
  const toRelative = (file: string) => path.relative(root, file).split(path.sep).join("/");
  const files = (await listTextFiles(root)).sort((a, b) => toRelative(a).localeCompare(toRelative(b)));
  if (files.length === 0) return noData("titles");
  const samples = [];
  for (const file of evenly(files, n)) {
    // 잘린 다바이트 문자가 끝에 남을 수 있다(표본 글이라 무방).
    const read = await readGuarded(guard, file, headBytes);
    if (read === null) continue;
    const relative = toRelative(file);
    const text = read.text;
    const heading = /^\s*#{1,6}\s+(.+)$/m.exec(text)?.[1]?.trim() ?? text.split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "";
    samples.push({ evidence: { kind: "title" as const, ref: relative, excerpt: clip(heading ? `${relative} — ${heading}` : relative, excerptChars) }, title: relative, text });
  }
  if (samples.length === 0) return noData("titles");
  return { source: "titles", samples, titles: files.slice(0, maxTitles).map(toRelative), skipped: null };
}
