// DOCX 파서(담당 C): mammoth 로 HTML 을 만들고 마크다운 글로 옮겨 문서 하나로 낸다(제목 스타일 → `#` 줄, 마크다운 청킹 대상).
// DOCX 는 zip 이라 파일 전체를 메모리에 올린다(파일 크기 상한 안). 그림은 버린다(base64 로 글에 섞이지 않게).
// mammoth 앞에서 zip 의 실제 해제 크기를 검사한다(zip.ts: XML 8MB · 전체 512MB · 항목 1만 개).
// 제목 = 문서 속성 제목(core.xml dc:title) → 첫 Heading1 → null(매핑이 파일 경로를 쓴다). PDF(문서 정보 Title)와 같이 파일이 밝힌 제목이 먼저다(title.ts).
import mammoth from "mammoth";
import type { Parser } from "../index.js";
import { readBytes, wholeFileMaxBytes } from "../stream/index.js";
import { htmlToMarkdown } from "./html.js";
import { docxTitle } from "./title.js";
import { checkZip, readEntry } from "./zip.js";

/** core.xml 을 읽는 상한(문서 속성은 보통 1KB 안팎). */
const coreMaxBytes = 256 * 1024;

export const parseDocx: Parser = async function* (file, signal, options) {
  if ((options?.startIndex ?? 0) > 0) return;
  const bytes = await readBytes(file, wholeFileMaxBytes, signal);
  // 압축 폭탄 검사(zip.ts): 실제로 풀어 본 크기가 상한을 넘으면 mammoth 에 넘기지 않는다(형식 오류로 건너뜀).
  await checkZip(bytes);
  const result = await mammoth.convertToHtml({ buffer: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) }, { convertImage: mammoth.images.imgElement(async () => ({ src: "" })) });
  const text = htmlToMarkdown(result.value);
  if (text === "") throw new Error("no extractable text");
  const core = await readEntry(bytes, "docProps/core.xml", coreMaxBytes).catch(() => null);
  yield { kind: "document", index: 0, text, title: docxTitle(core === null ? null : new TextDecoder().decode(core), text), markdown: true };
};
