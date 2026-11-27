// 큰 문서(수 MB) 처리 시간과 작업량. 시간은 기계마다 다르므로 판정은 결정적인 작업량(카운터가 센 글자 수 ÷ 입력 글자 수)으로 하고,
// 시간은 진단(t.diagnostic)으로 남긴다. 위치 탐색이 남은 글 전체를 상한으로 이분 탐색하면 작업량이 문서 길이에 비례해 커진다(이차 시간).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeCounter, qwenHfCounter, randomMarkdown, seeded } from "../testing/index.js";
import type { ChunkMethod, TokenCounter } from "../types/index.js";
import { chunkText, defaultChunkOptions } from "./index.js";

/** 센 글자 수를 모으는 카운터. 키 없음, 수명 = 측정 한 번. */
function metered(counter: TokenCounter) {
  const meter = { chars: 0, calls: 0 };
  return { meter, counter: { name: counter.name, count: (text: string) => ((meter.chars += text.length), meter.calls++, counter.count(text)) } };
}

function repeatTo(make: (seed: number) => string, chars: number): string {
  const parts: string[] = [];
  let length = 0;
  for (let seed = 1; length < chars; seed++) {
    const part = make(seed);
    parts.push(part);
    length += part.length;
  }
  return parts.join("").slice(0, chars);
}

const kinds: Record<string, (chars: number) => string> = {
  // 제목 · 표 · 펜스 · 문단이 섞인 마크다운
  markdown: (chars) => repeatTo((seed) => randomMarkdown(seed, 40), chars),
  // 줄바꿈 없는 한 문단(문장 단계까지 내려간다)
  paragraph: (chars) => repeatTo((seed) => randomMarkdown(seed, 40).replace(/\s+/g, " "), chars),
  // 공백 없는 글(토큰 창 단계까지 내려간다)
  unspaced: (chars) => {
    const random = seeded(11);
    return Array.from({ length: chars }, () => random.pick(["가", "나", "다", "漢", "字", "a", "b"])).join("");
  }
};

function measure(kind: string, chars: number, method: ChunkMethod, base: TokenCounter) {
  const input = kinds[kind](chars);
  const { meter, counter } = metered(base);
  const started = performance.now();
  const { chunks } = chunkText(input, { ...defaultChunkOptions, method }, counter);
  const ms = performance.now() - started;
  return { ms, chunks: chunks.length, work: meter.chars / input.length, calls: meter.calls, chars: input.length };
}

test("큰 문서: 작업량이 문서 길이에 비례한다(0.5MB → 2MB 에서 글자당 작업량이 늘지 않는다)", (t) => {
  for (const kind of Object.keys(kinds)) {
    for (const method of ["token", "recursive", "markdown"] as const) {
      const small = measure(kind, 500_000, method, fakeCounter);
      const large = measure(kind, 2_000_000, method, fakeCounter);
      t.diagnostic(
        `${kind}/${method}: 0.5MB ${small.ms.toFixed(0)}ms ${small.chunks} chunks work=${small.work.toFixed(1)} | 2MB ${large.ms.toFixed(0)}ms ${large.chunks} chunks work=${large.work.toFixed(1)}`
      );
      // 글자당 작업량(센 글자 ÷ 입력 글자)은 상수여야 한다. 이차 시간이면 4배 길이에서 약 4배가 된다. 4MB 측정 기록은 docs/testing.md.
      assert.ok(large.work <= small.work * 1.25 + 1, `${kind}/${method}: work grew ${small.work.toFixed(1)} → ${large.work.toFixed(1)}`);
      assert.ok(large.work < 60, `${kind}/${method}: work ${large.work.toFixed(1)} per character`);
      // 카운터 밖의 이차 비용(예: 절마다 전체 경계 집합을 다시 만듦)은 작업량에 안 잡힌다: 4배 길이에서 시간이 7배를 넘으면 실패.
      // 2026-11-28 회귀 기록: markdown 0.5MB 424ms → 2MB 3647ms(8.6배, 작업량은 5.9 그대로), 고친 뒤 4.0배.
      assert.ok(large.ms <= small.ms * 7 + 200, `${kind}/${method}: time grew ${small.ms.toFixed(0)}ms → ${large.ms.toFixed(0)}ms`);
    }
  }
});

test("큰 문서: Qwen3.5 tokenizer.json 카운터로 1MB 마크다운", { skip: qwenHfCounter() ? false : "Qwen tokenizer.json 이 없다" }, (t) => {
  for (const method of ["token", "recursive", "markdown"] as const) {
    const result = measure("markdown", 1_000_000, method, qwenHfCounter() as TokenCounter);
    t.diagnostic(`qwen-hf markdown/${method}: 1MB ${result.ms.toFixed(0)}ms ${result.chunks} chunks work=${result.work.toFixed(1)} calls=${result.calls}`);
    assert.ok(result.work < 60);
  }
});
