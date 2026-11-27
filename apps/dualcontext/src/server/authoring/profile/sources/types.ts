// 데이터 프로필 출처의 공통 모양. 출처(조사원 타입)마다 sources/<출처>/ 가 표본을 만든다.
import type { DataProfile, Evidence } from "dualcontext_domain/common";
import type { sampleChunks } from "../../../datasets/search/index.js";
import type { DatasetContext } from "../../../datasets/types.js";

/** 표본 하나: 근거(어디서 왔는지)와 주제 · 용어 분석에 쓰는 제목 · 글. */
export type Sample = { evidence: Evidence; title: string; text: string };

/** 출처가 돌려주는 표본 묶음. skipped 가 있으면 samples 는 비어 있다. */
export type SampleSet = { source: DataProfile["source"]; samples: Sample[]; titles: string[]; skipped: DataProfile["skipped"] };

/** 출처가 쓰는 바깥 세계. sampleChunks 는 시험에서 바꿔 끼운다(기본: datasets/search). */
export type SourceContext = { datasets: DatasetContext; sampleChunks: typeof sampleChunks };

export const noData = (source: DataProfile["source"]): SampleSet => ({ source, samples: [], titles: [], skipped: "no-data" });

/** items 에서 고르게 n 개(앞에서부터 같은 간격). n 이 길이 이상이면 전부. */
export function evenly<T>(items: T[], n: number): T[] {
  if (n <= 0) return [];
  if (items.length <= n) return [...items];
  const step = items.length / n;
  return Array.from({ length: n }, (_unused, index) => items[Math.floor(index * step)] as T);
}
