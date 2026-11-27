// DOCX 문서 제목 규칙(PDF 와 같은 순서): 문서 속성 제목(docProps/core.xml 의 dc:title) → 본문 첫 Heading1(마크다운 `# ` 줄) → 없으면 null(매핑이 파일 경로를 쓴다).
// PDF 는 문서 정보 Title 만 쓴다(pdf/index.ts). 둘 다 「파일이 스스로 밝힌 제목」을 먼저 본다.
import { decodeEntities } from "./html.js";

/** core.xml 글 → dc:title(공백 정리, 비면 null). */
export function coreTitle(xml: string): string | null {
  const match = /<dc:title(?:\s[^>]*)?>([\s\S]*?)<\/dc:title>/i.exec(xml);
  if (!match) return null;
  const title = decodeEntities((match[1] as string).replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
  return title === "" ? null : title;
}

/** 마크다운 글의 첫 1단계 제목(`# `). 코드 울타리 안은 보지 않는다. */
export function firstHeading1(text: string): string | null {
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s{0,3}(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const heading = /^\s{0,3}#\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) return (heading[1] as string).trim();
  }
  return null;
}

export const docxTitle = (core: string | null, markdown: string): string | null => (core !== null ? coreTitle(core) : null) ?? firstHeading1(markdown);
