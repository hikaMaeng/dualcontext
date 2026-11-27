// 빌드 실패 코드(담당 D). dataset_builds.error_code · 응답 errorCode 로 나가고 화면이 리소스 키로 바꾼다. error 는 운영자용 영어 설명.
import type { DatasetBuildErrorCode } from "dualcontext_domain/common";
import { isAbort } from "../../collect/abort/index.js";
import { ModelNotConfigured } from "../../model/index.js";
import { EmbeddingDimensionsMismatch } from "../embedding/index.js";
import { SourceError, type SourceErrorCode } from "../sources/index.js";

/** 빌드가 원인을 알고 던지는 실패. */
export class BuildError extends Error {
  readonly code: DatasetBuildErrorCode;
  constructor(code: DatasetBuildErrorCode, message: string) {
    super(message);
    this.name = "BuildError";
    this.code = code;
  }
}

// 출처 코드가 빌드 코드에 모두 들어 있는지 컴파일 때 확인한다(출처 담당이 코드를 더하면 여기서 lint 가 깨진다).
const sourceCode = (code: SourceErrorCode): DatasetBuildErrorCode => code;

/** 임베딩 호출의 오류를 빌드 코드로 감싼다. 취소는 그대로 둔다(빌드는 취소 · 종료로 처리한다). */
export function embeddingFailure(error: unknown): unknown {
  if (isAbort(error) || error instanceof BuildError) return error;
  if (error instanceof ModelNotConfigured) return new BuildError("model-not-configured", error.message);
  if (error instanceof EmbeddingDimensionsMismatch) return new BuildError("embedding-dimensions", error.message);
  return new BuildError("embedding", error instanceof Error ? error.message : String(error));
}

/** 실패 오류 → 코드. 모르는 것은 internal. */
export function errorCodeOf(error: unknown): DatasetBuildErrorCode {
  if (error instanceof BuildError) return error.code;
  if (error instanceof SourceError) return sourceCode(error.code);
  if (error instanceof ModelNotConfigured) return "model-not-configured";
  if (error instanceof EmbeddingDimensionsMismatch) return "embedding-dimensions";
  return "internal";
}
