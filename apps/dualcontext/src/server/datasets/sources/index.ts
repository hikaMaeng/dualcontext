// 출처 진입점(담당 C): 출처 종류마다 sources/<kind>/ 가 파일 · 행을 내놓고, parse · mapping 을 거쳐 DatasetDocument 로 만든다.
// 단계별 폴더: files(파일 목록 한 모양) · read(문서 스트리밍 · 예상 수) · revision(고정) · preview(표본). 오류는 errors 의 SourceError(status · code).
export { countDocuments, estimateDocuments, readDocuments } from "./read/index.js";
export { resolveRevision } from "./revision/index.js";
export { previewSource } from "./preview/index.js";
export { SourceError, type SourceErrorCode } from "./errors/index.js";
export { ensureFreeSpace, freeBytes, minFreeBytes } from "./disk/index.js";
