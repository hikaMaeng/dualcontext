// 코드베이스 출처: 이미 만들어진 구조 인덱스(collect/codebase 의 index.json)의 README(doc 심볼)와 심볼. 근거 kind = readme | symbol.
// 프로필은 클론 · 인덱싱을 시작하지 않는다(인덱스가 없으면 no-data). projects 설정이면 인덱스가 있는 하위 프로젝트(최대 maxProjects)를 읽는다.
import { codebaseConfigSchema, type CodebaseConfig } from "../../../../collect/codebase/config/index.js";
import { keyOf, resolveDirectory } from "../../../../collect/codebase/build.js";
import type { CodeIndex } from "../../../../collect/codebase/model/index.js";
import { listProjects } from "../../../../collect/codebase/projects/discover.js";
import { readIndex } from "../../../../collect/codebase/store/index.js";
import { clip, excerptChars } from "../../../quote/index.js";
import { evenly, noData, type Sample, type SampleSet } from "../types.js";

const maxProjects = 10;
/** 심볼 표본 글 상한(문자). */
const snippetChars = 1200;

/** 같은 경로의 단독 조사원과 같은 인덱스 키가 되도록 path 만 하위 폴더로 좁힌다(collect/codebase/projects 와 같은 규칙). */
const projectConfig = (config: CodebaseConfig, name: string): CodebaseConfig => ({ ...config, projects: false, path: `${(config.path ?? "").replace(/\/+$/, "")}/${name}` });

/** 인덱스 하나에서 README 류(doc) 먼저 docShare 개, 나머지는 doc 이 아닌 심볼에서 고르게. label 이 있으면 ref · 제목 앞에 `[label]`. */
export function samplesFromIndex(index: CodeIndex, n: number, label?: string): Sample[] {
  const prefix = label ? `[${label}] ` : "";
  const fileOf = (file: number) => index.files[file]?.path ?? "";
  const docs = index.symbols
    .filter((symbol) => symbol.kind === "doc")
    .sort((a, b) => Number(!/^readme/i.test(a.name)) - Number(!/^readme/i.test(b.name)) || fileOf(a.file).length - fileOf(b.file).length);
  const code = index.symbols.filter((symbol) => symbol.kind !== "doc");
  const docCount = Math.min(docs.length, Math.max(1, Math.floor(n / 4)));
  const picked = [...docs.slice(0, docCount), ...evenly(code, n - docCount)];
  return picked.map((symbol) => {
    const file = fileOf(symbol.file);
    if (symbol.kind === "doc") return { evidence: { kind: "readme" as const, ref: `${prefix}${file}`, excerpt: clip(symbol.snippet, excerptChars) }, title: `${prefix}${file}`, text: symbol.snippet.slice(0, snippetChars) };
    return {
      evidence: { kind: "symbol" as const, ref: `${prefix}${file}#${symbol.name}`, excerpt: clip(`${symbol.kind} ${symbol.name} — ${symbol.snippet}`, excerptChars) },
      title: `${prefix}${file}#${symbol.name}`,
      text: `${symbol.kind} ${symbol.name}\n${symbol.snippet.slice(0, snippetChars)}`
    };
  });
}

export async function sampleCodebase(dataDir: string, rawConfig: Record<string, unknown>, n: number): Promise<SampleSet> {
  const parsed = codebaseConfigSchema.safeParse(rawConfig);
  if (!parsed.success) throw new Error(`invalid codebase config: ${parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")}`);
  const config = parsed.data;
  const indexes: { label?: string; index: CodeIndex }[] = [];
  if (config.projects) {
    for (const name of await listProjects(await resolveDirectory(dataDir, config.path ?? ""))) {
      const index = await readIndex(dataDir, keyOf(projectConfig(config, name)));
      if (index) indexes.push({ label: name, index });
      if (indexes.length >= maxProjects) break;
    }
  } else {
    const index = await readIndex(dataDir, keyOf(config));
    if (index) indexes.push({ index });
  }
  if (indexes.length === 0) return noData("symbols");
  // 프로젝트마다 몫을 나눈다(앞 프로젝트가 나머지를 하나씩 더 가진다).
  const samples = indexes.flatMap((entry, position) => samplesFromIndex(entry.index, Math.floor(n / indexes.length) + (position < n % indexes.length ? 1 : 0), entry.label));
  if (samples.length === 0) return noData("symbols");
  return { source: "symbols", samples, titles: [...new Set(samples.filter((sample) => sample.evidence.kind === "readme").map((sample) => sample.title))], skipped: null };
}
