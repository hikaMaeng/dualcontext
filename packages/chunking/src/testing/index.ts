// 시험 도구(시험 파일만 쓴다): 가짜 카운터, 고정 씨앗 무작위 문서, Qwen tokenizer.json 찾기, 청킹 불변 조건 검사.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isBoundary } from "../fit/index.js";
import { sentenceBoundaries, skipSpace } from "../sentence/index.js";
import { findAtoms } from "../structure/index.js";
import { createHfCounter } from "../tokenizers/huggingface/index.js";
import type { ChunkOptions, ChunkResult, TokenCounter } from "../types/index.js";

/**
 * BPE 를 흉내 낸 결정적 카운터(O(n)): 공백 하나 + 라틴 낱말은 4글자당 1토큰, 공백 묶음은 1토큰, 그 밖은 코드 포인트당 1토큰(BMP 밖은 2토큰).
 * 경계에서 공백이 낱말에 붙으므로 구간 토큰 수가 더해지지 않는다(실제 BPE 처럼).
 */
export const fakeCounter: TokenCounter = {
  name: "fake",
  count(text) {
    let total = 0;
    for (const match of text.matchAll(/ ?[A-Za-z]+|\s+|[\s\S]/gu)) {
      const piece = match[0];
      if (/[A-Za-z]/.test(piece)) total += Math.ceil(piece.length / 4);
      else if (/^\s+$/.test(piece)) total += 1;
      else total += (piece.codePointAt(0) as number) > 0xffff ? 2 : 1;
    }
    return total;
  }
};

/** Qwen3.5 tokenizer.json 경로: 환경 변수 TOKENIZER_ORACLE_JSON, 없으면 허깅페이스 캐시. 없으면 null(그 시험은 건너뛴다). */
export function qwenTokenizerPath(): string | null {
  if (process.env.TOKENIZER_ORACLE_JSON) return process.env.TOKENIZER_ORACLE_JSON;
  const snapshots = join(homedir(), ".cache/huggingface/hub/models--Qwen--Qwen3.5-0.8B/snapshots");
  if (!existsSync(snapshots)) return null;
  return readdirSync(snapshots).map((name) => join(snapshots, name, "tokenizer.json")).find((path) => existsSync(path)) ?? null;
}

/** Qwen tokenizer.json 카운터(한 번 만들어 재사용). 키 없음, 수명 = 시험 프로세스. */
let qwen: TokenCounter | null | undefined;
export function qwenHfCounter(): TokenCounter | null {
  if (qwen === undefined) {
    const path = qwenTokenizerPath();
    qwen = path ? createHfCounter("Qwen/Qwen3.5-0.8B", JSON.parse(readFileSync(path, "utf8"))) : null;
  }
  return qwen;
}

/** 고정 씨앗 의사 난수(Park–Miller). */
export function seeded(seed: number) {
  let state = seed;
  const next = (limit: number) => (state = (state * 48271) % 2147483647) % limit;
  return { next, pick: <T>(items: T[]): T => items[next(items.length)] };
}

const words = ["data", "context", "embedding", "router", "vector", "chunk", "token", "search", "result", "query", "dataset", "pipeline"];
const korean = ["데이터", "청킹", "토큰", "조사원", "임베딩", "검색", "문서를", "나눈다", "한글", "경계"];
/** 서로게이트 쌍 · ZWJ 이모지 · 피부색 · 결합 악센트 · 조합형 한글(첫가끝) · 한자. */
const odd = ["😀", "👩\u200D👩\u200D👧\u200D👦", "👍🏽", "é", "e\u0301", "\u1100\u1161\u11A8", "漢字", "🚀", "😀😀"];

/** 문장 하나(라틴 · 한글 · 이모지 · 결합 문자 · 조합형 한글 섞음). */
function sentence(random: ReturnType<typeof seeded>): string {
  const length = 3 + random.next(14);
  const parts = Array.from({ length }, () => {
    const roll = random.next(10);
    if (roll < 5) return random.pick(words);
    if (roll < 8) return random.pick(korean);
    return random.pick(odd);
  });
  return parts.join(random.next(6) === 0 ? "" : " ") + random.pick([".", "!", "?", "다.", "。"]);
}

/** 마크다운 문서: front matter(가끔), 제목 계층, 문단, 작은 코드 펜스(안에 `#` 줄), 작은 표, 긴 공백 없는 글. */
export function randomMarkdown(seed: number, blocks: number): string {
  const random = seeded(seed);
  const out: string[] = [];
  if (random.next(3) === 0) out.push("---\ntitle: 시험\ntags: [a, b]\n---\n");
  for (let block = 0; block < blocks; block++) {
    const roll = random.next(12);
    if (roll < 2) out.push(`${"#".repeat(1 + random.next(4))} ${random.pick(korean)} ${random.pick(words)}\n`);
    else if (roll < 3) out.push("```ts\n# not a heading\nconst x = 1;\n\nreturn x;\n```\n");
    else if (roll < 4) out.push("| 이름 | 값 |\n| --- | --- |\n" + Array.from({ length: 1 + random.next(6) }, () => `| ${random.pick(korean)} | ${random.pick(words)} ${random.next(1000)} |`).join("\n") + "\n");
    else if (roll < 5) out.push(Array.from({ length: 40 + random.next(200) }, () => random.pick(["가", "나", "😀", "e\u0301", "漢"])).join("") + "\n");
    else out.push(Array.from({ length: 1 + random.next(8) }, () => sentence(random)).join(random.next(3) === 0 ? "\n" : " ") + "\n");
    out.push(random.next(3) === 0 ? "\n" : "\n\n");
  }
  return out.join("");
}

const isSpace = (char: string) => /\s/.test(char);
const isHighAt = (text: string, p: number) => p >= 0 && p < text.length && text.charCodeAt(p) >= 0xd800 && text.charCodeAt(p) <= 0xdbff;
const isLowAt = (text: string, p: number) => p >= 0 && p < text.length && text.charCodeAt(p) >= 0xdc00 && text.charCodeAt(p) <= 0xdfff;

/**
 * 청킹 결과의 불변 조건(외부 기준: 설계 문서 「청킹」 절과 docs/constraints.md 의 소비자 불변 조건).
 * - 토큰 상한: none 이 아니면 모든 청크 tokens + reservedTokens ≤ maxTokens, tokens 는 counter 로 다시 잰 값과 같다.
 * - 원문 보존: 청크 글의 본문 부분 === input.slice(start, end), 겹침을 빼면 본문 영역의 공백 아닌 모든 글자를 덮는다.
 * - 겹침: 이웃 청크가 겹치면 그 구간의 토큰 수 ≤ overlapTokens. 문장 단위 방식(recursive · markdown · semantic)은 마지막 문장 하나가 크면
 *   2 × overlapTokens 까지 허용하되 그때 겹침은 문장 하나다(겹침 안에 문장 단위 경계가 없다).
 * - 문장 단위: 문장 단위 방식이면 청크 시작 · 끝(공백 건너뜀)은 문장 단위 경계(sentenceBoundaries)이거나, 홀로 한도를 넘는 단위 안이다.
 * - 문자 경계: start · end 가 서로게이트 쌍 가운데가 아니다. 한도 48 이상이면 결합 문자 · ZWJ · 조합형 한글 가운데도 아니다
 *   (더 작은 한도에서는 글자 묶음 하나가 한도보다 클 수 있어 — 가족 이모지 11토큰 + 제목 경로 — 코드 포인트에서 끊는 것이 정해진 동작이다).
 * - 코드 펜스 · 표 행: 한도 안에 드는 펜스 · 행 가운데에 청크 경계가 없다(recursive · markdown).
 */
export function assertChunkInvariants(input: string, options: ChunkOptions, counter: TokenCounter, result: ChunkResult, bodyFrom = 0): void {
  const budget = options.maxTokens - options.reservedTokens;
  const sentenceMethod = options.method === "recursive" || options.method === "markdown" || options.method === "semantic";
  const boundaries = sentenceMethod ? sentenceBoundaries(input, bodyFrom, input.length, findAtoms(input, bodyFrom, input.length)) : [];
  const boundaryAt = new Set(boundaries.map((boundary) => boundary.at));
  const cutsCharacter = (p: number) => (options.maxTokens >= 48 ? !isBoundary(input, p) : isLowAt(input, p) && isHighAt(input, p - 1));
  const { chunks } = result;
  chunks.forEach((chunk, index) => {
    assert.equal(chunk.index, index);
    assert.equal(chunk.tokens, counter.count(chunk.text), `tokens of chunk ${index}`);
    if (options.method !== "none") assert.ok(chunk.tokens <= budget, `chunk ${index} has ${chunk.tokens} > ${budget} tokens`);
    const body = input.slice(chunk.start, chunk.end);
    assert.ok(body.trim() !== "", `chunk ${index} is blank`);
    if (options.method === "markdown") assert.ok(chunk.text.endsWith(body), `chunk ${index} text ends with its source range`);
    else assert.equal(chunk.text, body, `chunk ${index} text is its source range`);
    assert.ok(!cutsCharacter(chunk.start) && !cutsCharacter(chunk.end), `chunk ${index} cuts a character at ${chunk.start}..${chunk.end}`);
    if (index > 0) {
      const previous = chunks[index - 1];
      assert.ok(chunk.start >= previous.start && chunk.end > previous.end, `chunk ${index} order`);
      if (chunk.start < previous.end) {
        assert.ok(options.overlapTokens > 0, `chunk ${index} overlaps without overlapTokens`);
        const overlap = counter.count(input.slice(chunk.start, previous.end));
        // minTokens 합치기는 겹침을 넓힐 수 있으므로 겹침 상한은 합치기가 없을 때만 본다.
        if (options.minTokens === 0) {
          if (!sentenceMethod) assert.ok(overlap <= options.overlapTokens, `overlap ${overlap} > ${options.overlapTokens} at chunk ${index}`);
          else {
            assert.ok(overlap <= options.overlapTokens * 2, `overlap ${overlap} > 2 × ${options.overlapTokens} at chunk ${index}`);
            if (overlap > options.overlapTokens) {
              const inside = boundaries.some((boundary) => boundary.at > chunk.start && boundary.at < previous.end);
              assert.ok(!inside, `overlap ${overlap} > ${options.overlapTokens} at chunk ${index} spans more than one sentence`);
            }
          }
        }
      }
    }
  });
  // 덮기: 공백 아닌 글자는 어느 청크 안에 있다.
  let cursor = 0;
  for (let p = bodyFrom; p < input.length; p++) {
    if (isSpace(input[p])) continue;
    while (cursor < chunks.length && chunks[cursor].end <= p) cursor++;
    assert.ok(cursor < chunks.length && chunks[cursor].start <= p, `character ${p} (${JSON.stringify(input.slice(p, p + 10))}) is not covered`);
  }
  if (sentenceMethod) {
    // 문장 단위 경계: 경계가 아니면 그 위치를 품은 단위가 홀로(접두 없이) 한도를 넘어야 한다.
    const begin = skipSpace(input, bodyFrom, input.length);
    const sorted = boundaries.map((boundary) => boundary.at);
    // 마크다운도 같은 기준: 경로 때문에 문장을 자르게 되는 절은 경로를 붙이지 않으므로, 잘린 단위는 경로 없이도 몫을 넘는다.
    const limit = budget;
    for (const chunk of chunks) {
      for (const p of [chunk.start, chunk.end]) {
        const q = skipSpace(input, p, input.length);
        if (q <= begin || q >= input.length || boundaryAt.has(q)) continue;
        let k = sorted.length - 1;
        while (k >= 0 && sorted[k] > q) k--;
        const unitStart = k >= 0 ? sorted[k] : begin;
        const unitEnd = k + 1 < sorted.length ? sorted[k + 1] : input.length;
        const unitTokens = counter.count(input.slice(unitStart, unitEnd).trim());
        assert.ok(unitTokens > limit, `chunk boundary ${q} cuts a sentence unit ${unitStart}..${unitEnd} of ${unitTokens} tokens (budget ${budget}): ${JSON.stringify(input.slice(unitStart, Math.min(unitEnd, unitStart + 80)))}`);
      }
    }
    for (const atom of findAtoms(input, bodyFrom, input.length)) {
      const text = input.slice(atom.start, atom.end);
      if (counter.count(text) * 3 > budget) continue;
      const start = atom.start + (text.length - text.trimStart().length);
      const end = atom.start + text.trimEnd().length;
      for (const chunk of chunks) {
        for (const p of [chunk.start, chunk.end]) assert.ok(!(p > start && p < end), `${atom.kind} ${start}..${end} is cut at ${p}`);
      }
    }
  }
}

/**
 * 문장을 아는 무작위 산문(외부 기준 시험용). 문장마다 첫 라틴 글자를 대문자로 하고(소문자 시작은 약어 규칙이 문장 끝으로 보지 않는다),
 * 문장 사이는 공백 하나, 문단 사이는 빈 줄. fold > 0 이면 PDF 처럼 표시 폭 fold 칸에서 줄을 접는다(라틴은 가까운 공백에서, 한글 · 한자는 낱말 가운데서도).
 * starts = 실제 문장 시작 위치(생성기가 안다: 분할기의 판단과 무관한 기준).
 */
export function randomProse(seed: number, paragraphs: number, fold = 0): { text: string; starts: number[] } {
  const random = seeded(seed);
  const sentences: string[][] = [];
  for (let p = 0; p < paragraphs; p++) {
    sentences.push(Array.from({ length: 1 + random.next(7) }, () => {
      const raw = sentence(random);
      return raw.replace(/[a-z]/, (letter) => letter.toUpperCase());
    }));
  }
  const starts: number[] = [];
  let text = "";
  const wide = (char: string) => /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠]/.test(char);
  for (let p = 0; p < sentences.length; p++) {
    if (p > 0) text += "\n\n";
    let column = 0;
    let lastSpace = -1;
    sentences[p].forEach((item, k) => {
      if (k > 0) {
        text += " ";
        column++;
        lastSpace = text.length - 1;
      }
      starts.push(text.length);
      const chars = [...item];
      chars.forEach((char, c) => {
        text += char;
        column += wide(char) ? 2 : 1;
        if (char === " ") lastSpace = text.length - 1;
        // 접기: 가까운 공백(뒤 12칸 안)을 줄바꿈으로. 없으면 라틴 낱말 가운데는 하이픈을 넣어(영어 PDF 는 공백 · 하이픈에서 접는다),
        // 한글 · 한자 · 기호는 그 자리에서 접는다(한국어 PDF 는 낱말 가운데서도 접힌다).
        if (fold > 0 && column >= fold) {
          const insideLatin = /[A-Za-z]/.test(char) && /[A-Za-z]/.test(chars[c + 1] ?? "");
          if (lastSpace >= 0 && text.length - lastSpace <= 12) {
            text = `${text.slice(0, lastSpace)}\n${text.slice(lastSpace + 1)}`;
            column = [...text.slice(lastSpace + 1)].reduce((sum, c) => sum + (wide(c) ? 2 : 1), 0);
          } else {
            text += insideLatin ? "-\n" : "\n";
            column = 0;
          }
          lastSpace = -1;
        }
      });
    });
  }
  return { text, starts };
}
