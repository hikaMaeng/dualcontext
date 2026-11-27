// 원본 파일 폴백의 파일 고르기(순수). Parquet 변환본이 없을 때 저장소 파일 중 config · split 에 해당하는 것을 고른다.
// 1) README 의 configs[].data_files 가 있으면 그 패턴(glob)을 따른다.
// 2) 없으면 datasets 라이브러리의 기본 규칙처럼 경로 조각(/ _ - . 로 나눈 것)에 분할 이름(별칭 포함)이 있는 파일.
//    어느 파일에도 분할 이름이 없고 요청이 train 이면 데이터 파일 전부를 train 으로 본다.
import type { CardConfig, HubTreeFile } from "../hub/parse.js";

/** 파서가 다루는 형식(server/datasets/parse 와 맞춘다). */
export const dataExtensions = [".parquet", ".jsonl", ".ndjson", ".json", ".csv", ".tsv", ".txt", ".md", ".markdown", ".pdf", ".docx"];

const splitAliases: Record<string, string[]> = {
  train: ["train", "training"],
  validation: ["validation", "valid", "dev", "val"],
  test: ["test", "testing", "eval", "evaluation"]
};
const knownSplits = Object.keys(splitAliases);

/** 데이터 파일인지: 숨은 경로 · 루트 README 제외, 지원 확장자. */
export function isDataFile(path: string): boolean {
  const parts = path.split("/");
  if (parts.some((part) => part.startsWith("."))) return false;
  if (parts.length === 1 && /^readme\.md$/i.test(path)) return false;
  const lower = path.toLowerCase();
  return dataExtensions.some((extension) => lower.endsWith(extension));
}

/** data_files 패턴 → 정규식. `**` 는 여러 조각, `*` · `?` 는 한 조각 안. */
export function globToRegExp(pattern: string): RegExp {
  let source = "";
  const body = pattern.replace(/^\.?\//, "");
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (char === "*" && body[index + 1] === "*") {
      index++;
      if (body[index + 1] === "/") {
        source += "(?:.*/)?";
        index++;
      } else source += ".*";
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

const tokens = (path: string) => path.toLowerCase().split(/[/._-]+/);

function hasSplitToken(path: string, split: string): boolean {
  const names = splitAliases[split] ?? [split.toLowerCase()];
  return tokens(path).some((token) => names.includes(token));
}

/** 경로에 보이는 분할 이름(train · validation · test 순). 없으면 ["train"]. */
export function detectSplits(paths: string[]): string[] {
  const data = paths.filter(isDataFile);
  const found = knownSplits.filter((split) => data.some((path) => hasSplitToken(path, split)));
  return found.length > 0 ? found : ["train"];
}

export function selectSplitFiles(files: HubTreeFile[], target: { config: string; split: string; cardConfigs: CardConfig[] }): HubTreeFile[] {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const card = target.cardConfigs.find((entry) => entry.name === target.config);
  if (card) {
    const patterns = card.dataFiles.filter((entry) => entry.split === target.split).flatMap((entry) => entry.patterns.map(globToRegExp));
    return sorted.filter((file) => isDataFile(file.path) && patterns.some((pattern) => pattern.test(file.path)));
  }
  let data = sorted.filter((file) => isDataFile(file.path));
  // config 이름의 최상위 폴더가 있으면 그 아래로 좁힌다(카드 없이 config 별 폴더를 둔 저장소).
  if (target.config !== "default" && data.some((file) => file.path.startsWith(`${target.config}/`))) {
    data = data.filter((file) => file.path.startsWith(`${target.config}/`));
  }
  const matched = data.filter((file) => hasSplitToken(file.path, target.split));
  if (matched.length > 0) return matched;
  const anySplit = data.some((file) => knownSplits.some((split) => hasSplitToken(file.path, split)));
  return !anySplit && target.split === "train" ? data : [];
}
