// 작은 청크 합치기(minTokens): minTokens 미만인 청크를 다음 청크와, 안 되면 앞 청크와 합친다. 합친 결과도 budget 이하일 때만.
// 청크는 원문 순서이고 이웃끼리 붙어 있거나 겹치므로 합친 구간 [앞.start, 뒤.end) 는 이어진 원문이다. 한 번 훑기(선형).
import type { TokenCounter } from "../types/index.js";
import type { Render, Span } from "./render.js";

export function mergeSmall(spans: Span[], minTokens: number, budget: number, render: Render, counter: TokenCounter): Span[] {
  if (minTokens <= 0 || spans.length < 2) return spans;
  const join = (a: Span, b: Span): Span | null => {
    const rendered = render(a.start, Math.max(a.end, b.end));
    const tokens = counter.count(rendered.text);
    return tokens <= budget ? { ...rendered, tokens } : null;
  };
  const out: Span[] = [];
  let current = spans[0];
  for (let k = 1; k <= spans.length; k++) {
    const next = spans[k];
    if (next && (current.tokens < minTokens || next.tokens < minTokens)) {
      const merged = join(current, next);
      if (merged) {
        current = merged;
        continue;
      }
    }
    if (current.tokens < minTokens && out.length > 0) {
      const merged = join(out[out.length - 1], current);
      if (merged) {
        out[out.length - 1] = merged;
        current = next;
        if (!next) break;
        continue;
      }
    }
    out.push(current);
    if (!next) break;
    current = next;
  }
  return out;
}
