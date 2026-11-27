// 폴더 출처: 볼륨 폴더의 파일 제목(상대 경로)과 문서 첫 제목 줄 · 앞부분. 근거 kind = title, ref = 폴더 기준 상대 경로.
// 수집기(collect/folder)와 같은 경로 검증 · 확장자 · 파일 수 상한을 쓴다. 파일은 앞부분(headBytes)만 읽는다.
import { open, readdir } from "node:fs/promises";
// 서버는 리눅스 컨테이너에서만 돈다(수집기와 같이 posix 경로 규칙).
import { posix as path } from "node:path";
import { resolveVolumeFolder } from "../../../../collect/folder/index.js";
import { clip, excerptChars } from "../../../quote/index.js";
import { evenly, noData, type SampleSet } from "../types.js";

/** collect/folder 의 검색 대상과 같은 확장자 · 파일 수 상한. */
const textExtensions = new Set([".txt", ".md", ".markdown", ".csv", ".log"]);
const maxFiles = 300;
/** 파일당 읽는 앞부분(바이트). */
const headBytes = 4096;
const maxTitles = 50;

async function listFiles(folder: string): Promise<string[]> {
  const found: string[] = [];
  const stack = [folder];
  while (stack.length > 0 && found.length < maxFiles) {
    const current = stack.pop() as string;
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && textExtensions.has(path.extname(entry.name).toLowerCase())) found.push(full);
    }
  }
  return found.slice(0, maxFiles).map((file) => path.relative(folder, file)).sort((a, b) => a.localeCompare(b));
}

async function readHead(file: string): Promise<string> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(headBytes);
    const { bytesRead } = await handle.read(buffer, 0, headBytes, 0);
    // 잘린 다바이트 문자가 끝에 남을 수 있다(표본 글이라 무방).
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

export async function sampleFolder(dataDir: string, config: Record<string, unknown>, n: number): Promise<SampleSet> {
  const folder = resolveVolumeFolder(dataDir, config.path);
  let files: string[];
  try {
    files = await listFiles(folder);
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return noData("titles");
    throw error;
  }
  if (files.length === 0) return noData("titles");
  const samples = [];
  for (const relative of evenly(files, n)) {
    const text = await readHead(path.join(folder, relative));
    const heading = /^\s*#{1,6}\s+(.+)$/m.exec(text)?.[1]?.trim() ?? text.split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "";
    samples.push({ evidence: { kind: "title" as const, ref: relative, excerpt: clip(heading ? `${relative} — ${heading}` : relative, excerptChars) }, title: relative, text });
  }
  return { source: "titles", samples, titles: files.slice(0, maxTitles), skipped: null };
}
