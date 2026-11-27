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
