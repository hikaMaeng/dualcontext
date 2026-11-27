// 마크다운(.md) 파서(담당 C): 파일 하나 = 문서 하나(큰 파일은 펜스 밖 제목 줄에서 나눈다). front matter 제거는 청킹 설정이 맡는다(원문 그대로 넘긴다).
// 제목 = 코드 펜스 밖의 첫 ATX 제목(`# 제목`), 없으면 front matter 의 title, 그것도 없으면 null(매핑이 파일 경로를 쓴다).
import type { Parser } from "../index.js";
import { decodeText } from "../stream/index.js";
import { textParts } from "../text/parts.js";

/** 마크다운 글의 제목. */
export function markdownTitle(text: string): string | null {
  let body = text;
  let frontTitle: string | null = null;
  const front = /^---\r?\n([\s\S]*?)\r?\n(---|\.\.\.)\r?\n/.exec(text);
  if (front) {
    body = text.slice(front[0].length);
    const title = /^title:\s*(.+)$/m.exec(front[1] as string);
    if (title) frontTitle = (title[1] as string).trim().replace(/^(["'])(.*)\1$/, "$2") || null;
  }
  let fenced = false;
  for (const line of body.split("\n")) {
    if (/^\s{0,3}(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) return (heading[1] as string).trim();
  }
  return frontTitle;
}

export const parseMarkdown: Parser = async function* (file, signal, options) {
  const startIndex = options?.startIndex ?? 0;
  let index = 0;
  for await (const text of textParts(decodeText(file.stream(signal)), true)) {
    if (index >= startIndex) yield { kind: "document", index, text, title: markdownTitle(text), markdown: true };
    index += 1;
  }
};
