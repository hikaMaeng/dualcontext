// 업로드 출처(담당 C): 볼륨 `datasets/uploads/<uploadId>/` 에 스트리밍 저장. 파일 이름은 정리해서 쓴다(경로 이탈 · 숨김 · 예약 이름 차단).
// 상태: 디스크의 파일만(테이블 없음). 키 = uploadId(서버가 만든 무작위 id), 수명 = 데이터셋이 참조하는 동안. 참조 없는 업로드는 24시간 뒤 이 모듈이 지운다.
import type { Readable } from "node:stream";
import type { DatasetUploadResponse } from "dualcontext_domain/common";
import type { DatasetContext, SourceFile } from "../../types.js";

/** 본문 스트림을 저장한다. uploadId 가 없으면 새로 만든다. 상한(maxBytes)을 넘으면 지우고 오류(라우터가 413). */
export async function saveUpload(ctx: DatasetContext, input: { uploadId?: string; name: string; body: Readable; maxBytes: number }): Promise<DatasetUploadResponse> {
  throw new Error("not implemented: datasets/sources/upload");
}

/** 업로드의 파일들(이름 순). files 를 주면 그 이름만. */
export async function uploadFiles(ctx: DatasetContext, uploadId: string, files?: string[]): Promise<SourceFile[]> {
  throw new Error("not implemented: datasets/sources/upload");
}
