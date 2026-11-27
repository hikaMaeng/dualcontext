import { mergeSmall, packPieces, trimmedRender, type Span } from "../pack/index.js";
import { countMidSentenceCuts, sentenceBoundaries } from "../sentence/index.js";
import { splitPieces } from "../split/index.js";
import { findAtoms } from "../structure/index.js";
import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";
import { frontMatterEnd, readSections, type Heading, type Section } from "./sections.js";

const headingLine = (heading: Heading) => `${"#".repeat(heading.level)} ${heading.title}`.trimEnd();

/**
 * 마크다운: (stripFrontMatter 면 front matter 제거) → 제목에서 먼저 끊고 각 절을 재귀 분할한다. 코드 펜스 안에서는 제목으로 보지 않고
 * 펜스가 한도 안에 들면 쪼개지 않는다(표 행도). headingPrefix 면 상위 제목 경로(`# A > ## B`)를 청크 앞에 붙이고 그 토큰도 maxTokens 에 포함한다.
 * 절의 첫 청크는 제목 줄이 본문에 있으므로 조상 경로만 붙인다. 경로가 한도의 절반을 넘으면 그 절은 경로를 붙이지 않는다(본문 자리를 남긴다).
 * 경로 때문에 한도를 넘어 문장 가운데를 자르게 되는 절도 경로를 붙이지 않는다(문장 단위 보장이 경로보다 우선).
 * minTokens 합치기는 절 경계를 넘을 수 있다(합친 청크의 경로는 앞 청크의 것).
 */
export function chunkMarkdown(text: string, options: ChunkOptions, counter: TokenCounter): ChunkResult {
  const budget = options.maxTokens - options.reservedTokens;
  const from = options.stripFrontMatter ? frontMatterEnd(text) : 0;
  const atoms = findAtoms(text, from, text.length);
  const sections = readSections(text, from, text.length, atoms);
  const boundaries = sentenceBoundaries(text, from, text.length, atoms);
  // 절별 접두(경로 전체 · 조상만). 순번 = sections 순번, 수명 = 이 호출.
  const prefixes = sections.map((section) => {
    if (!options.headingPrefix || section.path.length === 0) return { full: "", ancestors: "" };
    const full = section.path.map(headingLine).join(" > ");
    if (counter.count(full) * 2 > budget) return { full: "", ancestors: "" };
    const ancestors = section.path.slice(0, -1).map(headingLine).join(" > ");
    return { full: `${full}\n\n`, ancestors: ancestors === "" ? "" : `${ancestors}\n\n` };
  });
  const sectionAt = (p: number) => {
    let lo = 0;
    let hi = sections.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (sections[mid].start <= p) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const render = trimmedRender(text, (start) => {
    const index = sectionAt(start);
    return start === sections[index].headingAt ? prefixes[index].ancestors : prefixes[index].full;
  });
  const spans: Span[] = [];
  let splitSentences = 0;
  sections.forEach((section, index) => {
    let split = splitPieces(text, section.start, section.end, budget, render, counter, boundaries);
    // 문장 단위 우선: 경로를 붙여서 한도를 넘게 된 문장 단위가 있으면(경로 없이 자르면 덜 자른다) 이 절은 경로를 붙이지 않는다.
    // render 는 prefixes 를 부를 때마다 읽으므로 여기서 비우면 묶기 · 합치기도 경로 없이 잰다.
    if (split.splitSentences > 0 && prefixes[index].full !== "") {
      const kept = prefixes[index];
      prefixes[index] = { full: "", ancestors: "" };
      const bare = splitPieces(text, section.start, section.end, budget, render, counter, boundaries);
      if (bare.splitSentences < split.splitSentences) split = bare;
      else prefixes[index] = kept;
    }
    splitSentences += split.splitSentences;
    for (const span of packPieces(text, split.pieces, budget, options.overlapTokens, render, counter, boundaries)) spans.push(span);
  });
  const merged = mergeSmall(spans, options.minTokens, budget, render, counter);
  const headingsOf = (section: Section) => section.path.map((heading) => heading.title);
  return {
    chunks: merged.map((span, index) => ({ index, text: span.text, tokens: span.tokens, start: span.start, end: span.end, headings: headingsOf(sections[sectionAt(span.start)]) })),
    oversized: 0,
    splitSentences,
    midSentenceCuts: countMidSentenceCuts(text, from, text.length, merged, boundaries),
    // 절이 바뀌는 곳(제목)은 겹치지 않는 것이 정해진 동작이므로 절 안의 이웃만 센다.
    noOverlapChunks: options.overlapTokens <= 0 ? 0 : merged.filter((span, k) => k > 0 && sectionAt(span.start) === sectionAt(merged[k - 1].start) && span.start >= merged[k - 1].end).length
  };
}
