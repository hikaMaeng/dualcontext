// 허깅페이스 클라이언트(담당 B). 토큰은 hf_settings 단일 행에만 있고, 조회 응답 · 로그 · 빌드 스냅샷에 넣지 않는다.
// Authorization 은 허깅페이스 호스트(huggingface.co, datasets-server.huggingface.co)에만 붙이고, CDN 으로의 리다이렉트에는 넘기지 않는다.
// 설계: apps/dualcontext/docs/dataset-design.md#설정-화면
// 폴더: errors(오류 분류 · 가림) · http(토큰 부착 · 리다이렉트 · 재시도) · hub(Hub API) · viewer(datasets-server) · files(적재 파일) · explore(분할 · 표본) · token(저장).
import type pg from "pg";
import type { HfPreviewResponse, HfSearchResponse, HfSplitsResponse, HfVerifyResult } from "dualcontext_domain/common";
import { HfError } from "./errors/index.js";
import { preview, splits } from "./explore/index.js";
import { datasetFiles, type FilesContext } from "./files/index.js";
import { abortableSleep, createHfHttp, type HfHttpConfig } from "./http/index.js";
import { modelJson, search, whoami } from "./hub/index.js";
import { readHfToken } from "./token/index.js";

export { HfError, httpStatusOf, type HfErrorCode } from "./errors/index.js";

/** 데이터셋 한 분할의 적재 대상 파일(revision 고정). parquet=true 면 datasets-server 변환본, false 면 저장소 원본 파일. */
export type HfDatasetFiles = {
  /** 파일이 고정된 커밋 sha. 변환본이면 refs/convert/parquet 의 커밋, 원본 파일이면 main(또는 받은 revision)의 커밋. 다시 넘기면 같은 목록이 나온다. */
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
  /** revision 을 주면 그 commit 기준의 분할(데이터셋에 고정한 revision 과 맞춘다). */
  splits: (dataset: string, revision?: string) => Promise<HfSplitsResponse>;
  preview: (request: { dataset: string; config: string; split: string; offset: number; length: number }) => Promise<HfPreviewResponse>;
  /** 적재할 파일 목록. revision 이 없으면 지금 시점(변환본 커밋 또는 main)의 sha 로 고정한다. */
  datasetFiles: (source: { repo: string; config: string; split: string; revision?: string }, signal?: AbortSignal) => Promise<HfDatasetFiles>;
  /** 파일 한 구간(Parquet 메타데이터 · 행 그룹 읽기용 HTTP Range). end 배타. */
  range: (url: string, start: number, end: number, signal?: AbortSignal) => Promise<ArrayBuffer>;
  /** 파일 전체를 스트림으로(JSONL · CSV 원본 파일용). */
  stream: (url: string, signal?: AbortSignal) => AsyncIterable<Uint8Array>;
  /** 모델 저장소의 JSON 파일(예: tokenizer.json). 없으면 null, gated 인데 토큰이 없거나 승인 전이면 오류. */
  modelJson: (model: string, file: string, signal?: AbortSignal) => Promise<unknown | null>;
};

/** 시험 · 다른 엔드포인트용. 기본은 공식 호스트. 토큰 부착 대상은 hubUrl · viewerUrl 의 origin 두 개뿐이다. */
export type HfClientOptions = Partial<Omit<HfHttpConfig, "authOrigins">> & { hubUrl?: string; viewerUrl?: string };

export const defaultHubUrl = "https://huggingface.co";
export const defaultViewerUrl = "https://datasets-server.huggingface.co";

/** 응답 본문을 흘려 읽으며 [start, end) 만 모은다(서버가 Range 를 무시하고 200 을 줄 때). */
async function sliceBody(body: ReadableStream<Uint8Array> | null, start: number, end: number): Promise<ArrayBuffer> {
  const out = new Uint8Array(end - start);
  let offset = 0;
  let filled = 0;
  if (!body) return out.buffer;
  const reader = body.getReader();
  try {
    while (filled < out.length) {
      const { done, value } = await reader.read();
      if (done) break;
      const from = Math.max(0, start - offset);
      const to = Math.min(value.length, end - offset);
      if (to > from) {
        out.set(value.subarray(from, to), filled);
        filled += to - from;
      }
      offset += value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return out.buffer.slice(0, filled);
}

/** 서버 시작 때 하나 만든다. 만들 때는 아무것도 부르지 않는다(토큰은 호출마다 DB 에서 읽는다). */
export function createHfClient(pool: pg.Pool, options: HfClientOptions = {}): HfClient {
  const hubUrl = (options.hubUrl ?? defaultHubUrl).replace(/\/+$/, "");
  const viewerUrl = (options.viewerUrl ?? defaultViewerUrl).replace(/\/+$/, "");
  const http = createHfHttp(
    {
      authOrigins: [new URL(hubUrl).origin, new URL(viewerUrl).origin],
      userAgent: options.userAgent ?? "dualcontext/0.1",
      retries: options.retries ?? 4,
      retryBaseMs: options.retryBaseMs ?? 500,
      retryCapMs: options.retryCapMs ?? 30_000,
      maxRedirects: options.maxRedirects ?? 10,
      sleep: options.sleep ?? abortableSleep
    },
    () => readHfToken(pool)
  );
  const ctx: FilesContext = { http, hubUrl, viewerUrl };

  return {
    hasToken: async () => (await http.token()) !== "",
    fetch: (url, init) => http.fetch(url, init),
    whoami: () => whoami(ctx),
    search: (query, limit) => search(ctx, query, limit),
    splits: (dataset, revision) => splits(ctx, dataset, revision),
    preview: (request) => preview(ctx, request),
    datasetFiles: (source, signal) => datasetFiles(ctx, source, signal),
    range: async (url, start, end, signal) => {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) throw new HfError("bad-request", "invalid range");
      const response = await http.request(url, "hub", { headers: { range: `bytes=${start}-${end - 1}` }, signal });
      // 206 도 요청한 길이까지만 읽는다(서버가 더 긴 본문을 줘도 통째로 받지 않는다).
      if (response.status === 206) return sliceBody(response.body, 0, end - start);
      return sliceBody(response.body, start, end);
    },
    stream: (url, signal) => ({
      async *[Symbol.asyncIterator]() {
        const response = await http.request(url, "hub", { signal });
        if (!response.body) return;
        const reader = response.body.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            yield value;
          }
        } finally {
          await reader.cancel().catch(() => undefined);
        }
      }
    }),
    modelJson: (model, file, signal) => modelJson(ctx, model, file, signal)
  };
}
