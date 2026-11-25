/**
 * 토크나이저 자산의 위치. 서버 번들(`dist/server/index.js`)에서는 같은 폴더의 `tokenizer/`(빌드가 복사한다),
 * 소스를 직접 돌리는 개발 · 시험(tsx)에서는 패키지의 기본 자산(undefined)이다.
 */
export function tokenizerAsset(base: string = import.meta.url): URL | undefined {
  return base.endsWith(".ts") ? undefined : new URL("./tokenizer/qwen35.merges.gz", base);
}
