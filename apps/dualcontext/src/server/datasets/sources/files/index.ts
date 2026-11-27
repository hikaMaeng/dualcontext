// 파일 출처(업로드 · 폴더 · HF)의 파일 목록을 한 모양으로(담당 C). 순서는 출처마다 고정이다: 업로드 = 이름 순, 폴더 = 깊이 우선 이름 순, HF = 저장소 경로 순.
import { createHash } from "node:crypto";
import type { DatasetLimits, DatasetSource, SourceRevision, TableSource } from "dualcontext_domain/common";
import type { DatasetContext, ReadOptions, SourceFile } from "../../types.js";
import { SourceError } from "../errors/index.js";
import { folderFiles } from "../folder/index.js";
import { huggingFaceFiles } from "../huggingface/index.js";
import { uploadFiles } from "../upload/index.js";

export type FileSource = Exclude<DatasetSource, TableSource>;

export type ListedFiles = {
  files: SourceFile[];
  /** HF 출처만: 고정한 commit sha · 변환본 여부 · 라이선스 · gated. */
  huggingface?: { revision: string; parquet: boolean; license: string | null; gated: boolean };
};

export async function sourceFiles(
  ctx: DatasetContext,
  source: FileSource,
  options: { limits: DatasetLimits; revision?: SourceRevision | null; signal?: AbortSignal; onSkip?: ReadOptions["onSkip"]; truncate?: boolean; onTruncated?: () => void }
): Promise<ListedFiles> {
  if (source.kind === "upload") return { files: await uploadFiles(ctx, source.uploadId, source.files.length > 0 ? source.files : undefined) };
  if (source.kind === "folder") return { files: await folderFiles(ctx, source, options.limits.maxFolderFiles, options.signal, options) };
  const pinned = options.revision?.kind === "huggingface" ? options.revision.sha : undefined;
  const { files, ...huggingface } = await huggingFaceFiles(ctx, source, pinned, options.signal);
  return { files, huggingface };
}

/** 파일 전체의 sha256(순차 읽기). */
export async function sha256Of(file: SourceFile, signal?: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of file.stream(signal)) hash.update(chunk);
  return hash.digest("hex");
}

/** 순차로 읽으며 sha256 을 재고, 끝까지 읽었는데 기대값과 다르면 source-changed(409). 중간에 멈추면 검사하지 않는다. */
export function verifiedFile(file: SourceFile, sha256: string): SourceFile {
  return {
    ...file,
    stream: async function* (signal) {
      const hash = createHash("sha256");
      for await (const chunk of file.stream(signal)) {
        hash.update(chunk);
        yield chunk;
      }
      if (hash.digest("hex") !== sha256) throw new SourceError("source-changed", 409, `file changed since the build started: ${file.path}`);
    }
  };
}

/** 파일 출처가 읽을 수 있는 파일인가(형식을 알고 상한 이하). */
export function readable(file: SourceFile, limits: DatasetLimits): boolean {
  return file.format !== null && file.size <= limits.maxFileBytes;
}
