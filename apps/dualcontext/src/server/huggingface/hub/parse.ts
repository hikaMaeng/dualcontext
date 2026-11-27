// Hub API 응답 → 내부 모양(순수). 응답 모양은 2026-11-27 공개 읽기 전용 호출로 확인했다:
//   GET /api/datasets?search=&limit=   [{ id, downloads, likes, gated(false|"auto"|"manual"), private, lastModified, description, tags["license:x", …] }]
//   GET /api/datasets/<repo>[/revision/<rev>]  { id, sha, private, gated, cardData{ license(string|string[]), configs[{config_name, data_files}] }, siblings[{rfilename}], tags }
//   GET /api/datasets/<repo>/tree/<rev>[/<path>]?recursive=true  [{ type:"file"|"directory", path, size, lfs?{size} }] (Link rel="next" 로 페이지)
//   GET /api/whoami-v2  { name, orgs[{name}], auth{ accessToken{ role } } } — huggingface.js packages/hub/src/lib/who-am-i.ts 의 타입
import type { HfSearchItem, HfVerifyResult } from "dualcontext_domain/common";
import { HfError } from "../errors/index.js";

/** 저장소 id: `owner/name` 또는 옛 정식 이름 `name`. 경로 이탈(`..`) · 빈 조각 · 특수문자를 막는다(URL 경로에 넣기 때문). */
export function isRepoId(value: string): boolean {
  return /^[A-Za-z0-9][\w.-]{0,95}(\/[A-Za-z0-9][\w.-]{0,95})?$/.test(value) && !value.split("/").some((part) => part.includes(".."));
}

/**
 * URL 경로 조각 하나. `.` · `..` 는 encodeURIComponent 를 지나도 그대로라 URL 이 정규화하며 경로를 올라간다
 * (config 「..」 → `/tree/<sha>/../<split>` 가 다른 API 경로가 된다). 그래서 거부한다(HfError bad-request → 400).
 */
export function encodeSegment(segment: string): string {
  if (segment === "." || segment === "..") throw new HfError("bad-request", "path segments '.' and '..' are not allowed");
  return encodeURIComponent(segment);
}

/** URL 경로용: 조각마다 인코딩(슬래시는 유지). 점 조각은 거부(encodeSegment). config · split · 파일 경로 · revision 이 모두 이것을 지난다. */
export const encodePath = (path: string): string => path.split("/").map(encodeSegment).join("/");

export type CardConfig ={ name: string; dataFiles: { split: string; patterns: string[] }[] };

export type HubRepoInfo = {
  id: string;
  sha: string;
  gated: boolean;
  private: boolean;
  license: string | null;
  /** 저장소 파일 경로(siblings). */
  files: string[];
  /** README 의 configs(data_files). 없으면 빈 배열. */
  cardConfigs: CardConfig[];
};

export type HubTreeFile = { path: string; size: number };

type Raw = Record<string, unknown>;
const record = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {});
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown): string[] => (typeof value === "string" ? [value] : list(value).filter((item): item is string => typeof item === "string"));

/** cardData.license(문자열 또는 배열) → tags 의 license:<x> 순. */
export function licenseOf(raw: Raw): string | null {
  const card = record(raw.cardData);
  const fromCard = strings(card.license)[0];
  if (fromCard) return fromCard;
  const tag = strings(raw.tags).find((entry) => entry.startsWith("license:"));
  return tag ? tag.slice("license:".length) : null;
}

/** gated 는 false | "auto" | "manual"(옛 응답은 true). */
export const gatedOf = (value: unknown): boolean => value === true || value === "auto" || value === "manual";

/** 카드 설명: 공백을 접고 300자로 자른다. */
export function shortDescription(value: unknown): string | null {
  const body = text(value)?.replace(/\s+/g, " ").trim();
  if (!body) return null;
  return body.length > 300 ? `${body.slice(0, 299)}…` : body;
}

export function toSearchItem(value: unknown): HfSearchItem | null {
  const raw = record(value);
  const id = text(raw.id);
  if (!id) return null;
  return {
    id,
    downloads: Number(raw.downloads ?? 0) || 0,
    likes: Number(raw.likes ?? 0) || 0,
    gated: gatedOf(raw.gated),
    private: raw.private === true,
    license: licenseOf(raw),
    lastModified: text(raw.lastModified),
    description: shortDescription(raw.description)
  };
}

export function toCardConfigs(cardData: unknown): CardConfig[] {
  const configs: CardConfig[] = [];
  for (const entry of list(record(cardData).configs)) {
    const raw = record(entry);
    const name = text(raw.config_name) ?? "default";
    const files = raw.data_files;
    let dataFiles: CardConfig["dataFiles"] = [];
    if (typeof files === "string" || (Array.isArray(files) && files.every((item) => typeof item === "string"))) {
      dataFiles = [{ split: "train", patterns: strings(files) }];
    } else {
      dataFiles = list(files)
        .map((item) => record(item))
        .map((item) => ({ split: text(item.split) ?? "train", patterns: strings(item.path) }))
        .filter((item) => item.patterns.length > 0);
    }
    configs.push({ name, dataFiles });
  }
  return configs;
}

export function toRepoInfo(value: unknown): HubRepoInfo {
  const raw = record(value);
  return {
    id: text(raw.id) ?? "",
    sha: text(raw.sha) ?? "",
    gated: gatedOf(raw.gated),
    private: raw.private === true,
    license: licenseOf(raw),
    files: list(raw.siblings).map((item) => text(record(item).rfilename)).filter((item): item is string => item !== null),
    cardConfigs: toCardConfigs(raw.cardData)
  };
}

export function toTreeFiles(entries: unknown[]): HubTreeFile[] {
  return entries
    .map((item) => record(item))
    .filter((item) => item.type === "file" && typeof item.path === "string")
    .map((item) => ({ path: item.path as string, size: Number(record(item.lfs).size ?? item.size ?? 0) || 0 }));
}

export function toVerifyResult(value: unknown): HfVerifyResult {
  const raw = record(value);
  const role = text(record(record(raw.auth).accessToken).role);
  const orgs = list(raw.orgs).map((item) => text(record(item).name)).filter((item): item is string => item !== null);
  return { ok: true, ...(text(raw.name) ? { name: text(raw.name) as string } : {}), ...(role ? { role } : {}), orgs };
}
