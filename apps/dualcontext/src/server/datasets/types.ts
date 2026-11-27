// 데이터셋 서버 모듈들 사이의 계약(타입만). 출처 · 파서 · 매핑(sources, parse, mapping)이 만든 문서를 빌드(build)가 청킹(chunk) · 임베딩 · 저장한다.
// 이 파일은 여러 담당이 함께 기대는 경계다: 필드를 바꾸면 apps/dualcontext/docs/internals.md#데이터셋-서버-경계 와 함께 고친다.
import type pg from "pg";
import type { DatasetFormat, DatasetLimits } from "dualcontext_domain/common";
import type { HfClient } from "../huggingface/index.js";
import type { ModelClient } from "../model/index.js";

/** 데이터셋 작업이 쓰는 바깥 세계. 서버가 하나 만든다(admin 라우터 · 빌더가 같이 쓴다). */
export type DatasetContext = {
  pool: pg.Pool;
  model: ModelClient;
  /** 데이터 볼륨 절대 경로. 업로드는 `<dataDir>/datasets/uploads/<uploadId>/`, 폴더 출처는 이 아래 상대 경로. */
  dataDir: string;
  hf: HfClient;
};

/**
 * 출처가 내놓는 파일 하나. 파서는 순차 스트림(stream) 또는 구간 읽기(slice, Parquet 처럼 끝에서 메타데이터를 읽는 형식)로 읽는다.
 * 파일 전체를 메모리에 올리지 않는다(컨테이너 메모리 상한 4GB 를 크롤러와 나눈다).
 */
export type SourceFile = {
  /** 출처 안의 상대 경로(업로드: 정리된 파일 이름, 폴더: 폴더 기준 경로, HF: 저장소 경로). 문서 id 의 앞부분이 된다. */
  path: string;
  size: number;
  format: DatasetFormat | null;
  stream: (signal?: AbortSignal) => AsyncIterable<Uint8Array>;
  slice: (start: number, end: number, signal?: AbortSignal) => Promise<ArrayBuffer>;
};

/** 파서가 내놓는 레코드: 표 형태의 행 하나 또는 글 문서 하나. */
export type ParsedRecord =
  | { kind: "row"; index: number; values: Record<string, unknown> }
  | { kind: "document"; index: number; text: string; title: string | null; markdown: boolean };

/**
 * 매핑까지 적용된 문서 하나: 빌드가 청킹 · 임베딩하는 단위.
 * docId 는 데이터셋 안에서 유일하고 같은 데이터면 같은 값이다(빌드 재개 `(doc_id, chunk_index)` 와 다시 동기화의 기준).
 * 출처는 문서를 docId 순서와 무관하게 **항상 같은 순서**로 내놓는다(재개가 afterDocId 이후부터 이어 간다).
 */
export type DatasetDocument = {
  docId: string;
  /** 원본 ID(매핑의 sourceId, 없으면 행 번호 또는 파일 경로). */
  sourceId: string;
  title: string;
  body: string;
  /** 임베딩할 글(매핑의 embedText, 비면 body). */
  embedText: string;
  /** 마크다운 청킹 대상인지(MD 파일). */
  markdown: boolean;
  /** 표 형태 행인지(행 경계를 넘어 합치지 않는다). */
  tabular: boolean;
  /** body + embedText + title 의 sha256(다시 동기화에서 벡터 복사 판단). */
  contentHash: string;
};

/** 빌드 · 미리보기가 청킹 결과로 다루는 청크(문서 하나에서 나온 것). */
export type DatasetChunk = {
  docId: string;
  sourceId: string;
  chunkIndex: number;
  title: string;
  /** 저장 · 컨텍스트에 싣는 글. */
  body: string;
  /** 임베딩에 보낼 글(문서 접두 문구는 붙이기 전). */
  embedText: string;
  tokenCount: number;
  contentHash: string;
};

export type ReadOptions = {
  signal?: AbortSignal;
  limits: DatasetLimits;
  /** 재개: 이 docId 까지는 건너뛴다(그 문서 자체도 건너뛴다). */
  afterDocId?: string;
  /** 건너뛴 파일 · 행(형식 미지원 · 크기 초과 · 파싱 실패). 빌드가 documentsSkipped 로 센다. */
  onSkip?: (path: string, reason: "unsupported" | "too-large" | "parse-error" | "symlink-outside", detail?: string) => void;
};
