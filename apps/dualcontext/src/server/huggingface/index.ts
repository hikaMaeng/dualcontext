// 허깅페이스 클라이언트(담당 B). 토큰은 hf_settings 단일 행에만 있고, 조회 응답 · 로그 · 빌드 스냅샷에 넣지 않는다.
// Authorization 은 허깅페이스 호스트(huggingface.co, datasets-server.huggingface.co)에만 붙이고, CDN 으로의 리다이렉트에는 넘기지 않는다.
// 설계: apps/dualcontext/docs/dataset-design.md#설정-화면
import type pg from "pg";
import type { HfPreviewResponse, HfSearchResponse, HfSplitsResponse, HfVerifyResult } from "dualcontext_domain/common";

/** 데이터셋 한 분할의 적재 대상 파일(revision 고정). parquet=true 면 datasets-server 변환본, false 면 저장소 원본 파일. */
export type HfDatasetFiles = {
  revision: string;
  parquet: boolean;
  license: string | null;
  gated: boolean;
  files: { path: string; url: string; size: number }[];
};

export type HfClient = {
  hasToken: () => Promise<boolean>;
  /** 허깅페이스 호스트에만 토큰을 붙이는 fetch. 리다이렉트는 직접 따라가며 호스트가 바뀌면 Authorization 을 뗀다. */
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;
  whoami: () => Promise<HfVerifyResult>;
  search: (query: string, limit: number) => Promise<HfSearchResponse>;
  splits: (dataset: string) => Promise<HfSplitsResponse>;
  preview: (request: { dataset: string; config: string; split: string; offset: number; length: number }) => Promise<HfPreviewResponse>;
  /** 적재할 파일 목록. revision 이 없으면 지금 main 의 sha 로 고정한다. */
  datasetFiles: (source: { repo: string; config: string; split: string; revision?: string }, signal?: AbortSignal) => Promise<HfDatasetFiles>;
  /** 파일 한 구간(Parquet 메타데이터 · 행 그룹 읽기용 HTTP Range). end 배타. */
  range: (url: string, start: number, end: number, signal?: AbortSignal) => Promise<ArrayBuffer>;
  /** 파일 전체를 스트림으로(JSONL · CSV 원본 파일용). */
  stream: (url: string, signal?: AbortSignal) => AsyncIterable<Uint8Array>;
  /** 모델 저장소의 JSON 파일(예: tokenizer.json). 없으면 null, gated 인데 토큰이 없거나 승인 전이면 오류. */
  modelJson: (model: string, file: string, signal?: AbortSignal) => Promise<unknown | null>;
};

/** 서버 시작 때 하나 만든다. 만들 때는 아무것도 부르지 않는다(토큰은 호출마다 DB 에서 읽는다). */
export function createHfClient(pool: pg.Pool): HfClient {
  const pending = (name: string) => async (): Promise<never> => {
    throw new Error(`not implemented: huggingface/${name}`);
  };
  return {
    hasToken: pending("hasToken"),
    fetch: pending("fetch"),
    whoami: pending("whoami"),
    search: pending("search"),
    splits: pending("splits"),
    preview: pending("preview"),
    datasetFiles: pending("datasetFiles"),
    range: pending("range"),
    stream: () => {
      throw new Error("not implemented: huggingface/stream");
    },
    modelJson: pending("modelJson")
  };
}
