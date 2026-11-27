// 출처 · 업로드 오류(담당 C). 관리 라우터가 status 를 그대로 HTTP 상태로, code 를 화면 분기용 코드로 쓴다.
// message 는 운영자용 영어 설명이고 화면 문구가 아니다(화면은 code 를 리소스 키로 바꾼다).

export type SourceErrorCode =
  | "invalid-request"
  | "invalid-path"
  | "not-found"
  | "not-a-directory"
  | "pgdata"
  | "outside-volume"
  | "invalid-name"
  | "unsupported-format"
  | "too-large"
  | "too-many-files"
  | "insufficient-storage"
  | "invalid-upload"
  | "not-fixed-shape"
  | "source-changed"
  | "no-documents";

export class SourceError extends Error {
  readonly status: number;
  readonly code: SourceErrorCode;
  constructor(code: SourceErrorCode, status: number, message: string) {
    super(message);
    this.name = "SourceError";
    this.code = code;
    this.status = status;
  }
}

/**
 * 동시 업로드 상한(upload/reservations.ts): 429 `too-many-uploads`. 업로드 라우터에서만 나고 빌드 오류 코드로 옮겨지지 않으므로
 * SourceErrorCode(빌드가 그대로 쓰는 코드 집합)에 넣지 않고 따로 둔다. 응답은 admin/dataset-sources/respond.ts 가 만든다.
 */
export class UploadsBusy extends Error {
  readonly status = 429;
  readonly code = "too-many-uploads";
  constructor(message: string) {
    super(message);
    this.name = "UploadsBusy";
  }
}

/**
 * 데이터셋이 가리키는 업로드를 지우려 함(upload/remove.ts): 409 `upload-in-use` + 참조하는 데이터셋. 지우기 경로에서만 나고 빌드 오류 코드가 아니므로
 * UploadsBusy 처럼 SourceErrorCode 밖에 둔다. 화면은 이 응답이면 서버 파일을 남기고 목록에서만 뺀다.
 */
export class UploadInUse extends Error {
  readonly status = 409;
  readonly code = "upload-in-use";
  constructor(readonly usedBy: { id: number; name: string }[]) {
    super(`upload is used by datasets: ${usedBy.map((dataset) => dataset.name).join(", ")}`);
    this.name = "UploadInUse";
  }
}
