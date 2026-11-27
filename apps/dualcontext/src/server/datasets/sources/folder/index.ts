// 폴더 출처(담당 C): 볼륨 안 경로(`workspace/<project>/docs`)와 포함 · 제외 glob. 읽기 전용 bind mount 를 재사용한다.
// 심볼릭 링크는 실제 경로를 다시 검사해 볼륨 밖 · pgdata 를 막는다. 경로 검증은 collect/folder 의 resolveVolumeFolder 와 같은 규칙.
import type { DatasetFolderListing, FolderSource } from "dualcontext_domain/common";
import type { DatasetContext, SourceFile } from "../../types.js";

/** `GET /dataset-folders` — 한 단계 목록(폴더 먼저, 이름 순). 항목 상한을 넘으면 truncated. */
export async function listFolder(ctx: DatasetContext, relative: string): Promise<DatasetFolderListing> {
  throw new Error("not implemented: datasets/sources/folder");
}

/** 포함 · 제외 glob 에 맞는 파일(경로 순). maxFiles 를 넘으면 오류. */
export async function folderFiles(ctx: DatasetContext, source: FolderSource, maxFiles: number, signal?: AbortSignal): Promise<SourceFile[]> {
  throw new Error("not implemented: datasets/sources/folder");
}
