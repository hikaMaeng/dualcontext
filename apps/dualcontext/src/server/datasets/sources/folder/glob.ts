// 포함 · 제외 glob(순수 로직). 경로는 폴더 기준 상대 경로이고 구분자는 `/`.
// 문법: `*`(구분자 제외 아무 글자) · `?` · `**`(여러 단계, `**/` 는 0단계 포함) · `[abc]` `[!a-z]` · `{md,txt}`.
// `/` 가 없는 패턴은 어느 단계의 파일 이름에도 맞는다(gitignore 와 같다: `*.md` = 모든 단계의 .md). `/` 가 있으면 폴더 기준 전체 경로에 맞춘다.

function escapeRegex(text: string): string {
  return text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

function convert(pattern: string): string {
  let out = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i] as string;
    if (char === "*") {
      if (pattern[i + 1] === "*") {
        if (pattern[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else out += "[^/]*";
    } else if (char === "?") out += "[^/]";
    else if (char === "[") {
      const close = pattern.indexOf("]", i + 2);
      if (close === -1) out += "\\[";
      else {
        let body = pattern.slice(i + 1, close);
        const negate = body[0] === "!" || body[0] === "^";
        if (negate) body = body.slice(1);
        out += `[${negate ? "^/" : ""}${body.replace(/\\/g, "\\\\")}]`;
        i = close;
      }
    } else if (char === "{") {
      const close = pattern.indexOf("}", i + 1);
      if (close === -1) out += "\\{";
      else {
        out += `(?:${pattern
          .slice(i + 1, close)
          .split(",")
          .map(convert)
          .join("|")})`;
        i = close;
      }
    } else out += escapeRegex(char);
  }
  return out;
}

function anchored(clean: string, rooted: boolean): RegExp {
  return new RegExp(`${rooted ? "^" : "^(?:.*/)?"}${convert(clean)}$`, "u");
}

/** 패턴 하나의 판정기. file: 파일 경로가 맞는가. dir: 폴더 경로가 `<접두>/**` 꼴 패턴에 통째로 맞는가(제외 패턴으로 탐색을 가지치기). */
export function globMatcher(pattern: string): { file: (relative: string) => boolean; dir: (relative: string) => boolean } {
  const clean = pattern.trim().replace(/^(\.\/)+/, "").replace(/^\/+/, "");
  const rooted = clean.includes("/");
  const file = anchored(clean, rooted);
  const dirPattern = clean.endsWith("/**") ? anchored(clean.slice(0, -3), rooted) : null;
  return { file: (relative) => file.test(relative), dir: (relative) => dirPattern !== null && dirPattern.test(relative) };
}
