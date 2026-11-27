// PDF 파서(담당 C): unpdf(pdf.js 서버리스 빌드)로 쪽마다 글을 뽑아 문서 하나로 잇는다(쪽 사이는 빈 줄).
// PDF 는 끝의 교차 참조 표부터 읽어야 해 파일 전체를 메모리에 올린다(파일 크기 상한 안). 글이 없는 PDF(스캔 이미지)는 형식 오류로 건너뛴다.
// 제목 = 문서 정보의 Title, 없으면 null(매핑이 파일 경로를 쓴다). 표 · 다단 배치의 글 순서는 pdf.js 의 글 조각 순서를 따른다.
import { extractText, getDocumentProxy, getMeta } from "unpdf";
import type { Parser } from "../index.js";
import { readBytes, wholeFileMaxBytes } from "../stream/index.js";
import { checkPdfStreams } from "./scan.js";

/** 쪽 글 정리: 줄 끝 공백과 3줄 이상 빈 줄을 줄인다. */
export function tidyPageText(text: string): string {
  return text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const parsePdf: Parser = async function* (file, signal, options) {
  if ((options?.startIndex ?? 0) > 0) return;
  const bytes = await readBytes(file, wholeFileMaxBytes, signal);
  // 압축 폭탄 검사(scan.ts): 스트림을 실제로 풀어 본 합이 상한(128MB)을 넘으면 pdf.js 에 넘기지 않는다(형식 오류로 건너뜀).
  await checkPdfStreams(bytes);
  const pdf = await getDocumentProxy(bytes);
  try {
    const { text } = await extractText(pdf, { mergePages: false });
    const body = text.map(tidyPageText).filter((page) => page !== "").join("\n\n");
    if (body === "") throw new Error("no extractable text (scanned or image-only PDF)");
    const { info } = await getMeta(pdf);
    const rawTitle = (info as unknown as Record<string, unknown>).Title;
    const title = typeof rawTitle === "string" && rawTitle.trim() !== "" ? rawTitle.trim() : null;
    yield { kind: "document", index: 0, text: body, title, markdown: false };
  } finally {
    // unpdf 의 프록시 판에 따라 destroy 가 없을 수 있다(있으면 워커 · 글꼴 자원을 바로 놓는다).
    await (pdf as { destroy?: () => Promise<void> }).destroy?.();
  }
};
