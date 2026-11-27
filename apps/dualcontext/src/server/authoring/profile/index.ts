// 데이터 프로필 · 이웃 대조(담당 F). 표본 출처는 조사원 타입별 sources/<출처>/: 벡터 데이터 = 데이터셋 청크(sampleChunks, 담당 D) 또는 옛 테이블 행 ·
// 크롤 = 제목과 장 · 폴더 = 파일 제목 · 코드베이스 = README 와 심볼. 웹 검색처럼 데이터가 없으면 skipped(모델을 부르지 않는다).
// 용어 · 언어 · 시점은 기계적 통계(terms.ts), 주제는 모델 호출 한 번(topics.ts, withUsage stage "authoring"). 아무것도 저장하지 않는다.
import type { DataProfile, ResearcherDraft } from "dualcontext_domain/common";
import type { Deps } from "../../augment/index.js";
import { sampleChunks } from "../../datasets/search/index.js";
import type { DatasetContext } from "../../datasets/types.js";
import { withUsage } from "../../tokens/scope/index.js";
import { askModel } from "../quote/index.js";
import { sampleDraft, type SourceContext } from "./sources/index.js";
import { languageShares, periodOf, topTerms } from "./terms.js";
import { parseTopics, topicsPrompt } from "./topics.js";

export { compareNeighbors, type NeighborPorts } from "./neighbors/index.js";

/** 표본 수 상한(요청 sampleSize 를 여기서 자른다). 프롬프트 크기와 관리 API 본문(100kb)을 묶는다. */
export const maxSampleSize = 50;
export const defaultSampleSize = 20;
const maxTerms = 30;
const maxTitles = 50;

export type ProfilePorts = { sampleChunks?: Pick<SourceContext, "sampleChunks">["sampleChunks"] };

export async function profileDraft(deps: Deps, datasets: DatasetContext, draft: ResearcherDraft, sampleSize: number, ports: ProfilePorts = {}): Promise<DataProfile> {
  const n = Math.max(1, Math.min(maxSampleSize, Math.floor(sampleSize) || defaultSampleSize));
  const set = await sampleDraft({ datasets, sampleChunks: ports.sampleChunks ?? sampleChunks }, draft, n);
  if (set.skipped !== null || set.samples.length === 0) {
    return { source: set.source, topics: [], terms: [], titles: [], languages: [], period: null, samples: [], skipped: set.skipped ?? "no-data" };
  }
  const texts = set.samples.map((sample) => `${sample.title}\n${sample.text}`);
  const { prompt, table } = topicsPrompt(set.samples);
  const chat = (text: string) => withUsage({ stage: "authoring", researcher: draft.name }, () => deps.model.chat(text));
  const topics = await askModel("profile", "topics", chat, prompt, (answer) => parseTopics(answer, table));
  return {
    source: set.source,
    topics,
    terms: topTerms(texts, maxTerms),
    titles: set.titles.slice(0, maxTitles),
    languages: languageShares(texts),
    period: periodOf(texts),
    samples: set.samples.map((sample) => sample.evidence),
    skipped: null
  };
}
