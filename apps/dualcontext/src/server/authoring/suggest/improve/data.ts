// 개선 제안에 넣는 데이터 표본. 화면이 프로필을 보내지 않아도 서버가 조사원의 데이터(데이터셋 청크 · 옛 테이블 행 · 폴더 · 크롤 · 코드베이스)에서
// 표본을 스스로 읽는다(profile/sources, 모델 호출 없음). 설명이 데이터와 어긋날 때 모델이 데이터를 사실로 보고 고치게 하는 재료다.
import type { DataProfile, Evidence, ResearcherDraft } from "dualcontext_domain/common";
import { sampleChunks } from "../../../datasets/search/index.js";
import type { DatasetContext } from "../../../datasets/types.js";
import type { ProfilePorts } from "../../profile/index.js";
import { sampleDraft } from "../../profile/sources/index.js";

/** 개선 프롬프트에 싣는 표본 수(초안 제안의 기본 20 보다 작게: 진단된 질의와 함께 들어간다). */
export const improveSampleSize = 12;

/**
 * 표본: 요청 프로필에 표본이 있으면 그것(화면이 초안 절에서 만든 것), 없으면 서버가 읽는다. 데이터가 없는 타입(웹 검색) · 준비 안 된 데이터셋은 빈 배열.
 * 읽기 실패는 제안을 막지 않는다(표본 없이 묻고 로그를 남긴다).
 */
export async function improveSamples(datasets: DatasetContext, draft: ResearcherDraft, given: DataProfile | undefined, ports: ProfilePorts = {}): Promise<Evidence[]> {
  if (given && given.samples.length > 0) return given.samples.slice(0, improveSampleSize);
  try {
    const set = await sampleDraft({ datasets, sampleChunks: ports.sampleChunks ?? sampleChunks }, draft, improveSampleSize);
    return set.samples.map((sample) => sample.evidence);
  } catch (error) {
    console.error(`authoring improve: samples skipped (${error instanceof Error ? error.message : String(error)})`);
    return [];
  }
}
