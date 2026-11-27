// mammoth 가 만든 HTML → 마크다운 글(순수 로직). mammoth 출력은 닫힌 태그의 작은 집합(p · h1~h6 · ul/ol/li · table/tr/td/th · a · strong/em · br)이라
// 정규식 치환으로 충분하다. 제목은 `#` 줄로 남겨 마크다운 청킹이 쓰고, 굵게 · 기울임 · 링크는 글만 남긴다(임베딩 글에 기호를 섞지 않는다).

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return entities[name.toLowerCase()] ?? whole;
  });
}

export function htmlToMarkdown(html: string): string {
  const text = html
    .replace(/<img\b[^>]*>/gi, "")
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_whole, level: string, inner: string) => `\n\n${"#".repeat(Number(level))} ${inner.replace(/<[^>]+>/g, "").trim()}\n\n`)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(ul|ol)>/gi, "\n\n")
    .replace(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi, (_whole, _kind: string, inner: string) => ` ${inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()} |`)
    .replace(/<tr\b[^>]*>/gi, "\n|")
    .replace(/<\/table>/gi, "\n\n")
    .replace(/<\/?p\b[^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(text)
    .replace(/\|[ \t]*\n\n+(?=\|)/g, "|\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n- \n+/g, "\n- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
