import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeCounter, qwenHfCounter } from "../testing/index.js";
import type { TokenCounter } from "../types/index.js";
import { fitPrefix, fitSuffix, isBoundary, snapDown } from "./index.js";

test("문자 경계: 서로게이트 쌍 · ZWJ · 피부색 · 결합 악센트 · 조합형 한글 가운데는 경계가 아니다", () => {
  const cases: [string, number[]][] = [
    ["a😀b", [2]],
    ["👩\u200D👧", [1, 2, 3, 4]],
    ["👍🏽", [1, 2, 3]],
    ["e\u0301x", [1]],
    ["\u1100\u1161\u11A8가", [1, 2]]
  ];
  for (const [text, inside] of cases) {
    for (let i = 0; i <= text.length; i++) assert.equal(isBoundary(text, i), !inside.includes(i), `${JSON.stringify(text)} at ${i}`);
  }
  // 완성형 한글은 UTF-16 한 칸이므로 글자 사이가 모두 경계다.
  for (let i = 0; i <= 3; i++) assert.ok(isBoundary("한글자", i));
  assert.equal(snapDown("👩\u200D👧", 3, 0), 0);
});

/** 결과가 한도 이하이고, 한 글자를 더하면 한도를 넘는지(가짜 카운터는 위치에 단조라 가장 긴 앞부분을 확인할 수 있다). */
function assertMaximal(text: string, start: number, max: number, counter: TokenCounter) {
  // 시작도 글자 경계에서(실제 호출자는 언제나 경계에서 시작한다).
  let from = start;
  while (!isBoundary(text, from)) from++;
  const end = fitPrefix(text, from, max, counter);
  assert.ok(end > from);
  assert.ok(isBoundary(text, end), `boundary at ${end}`);
  assert.ok(counter.count(text.slice(from, end)) <= max);
  if (end < text.length) {
    let next = end + 1;
    while (!isBoundary(text, next)) next++;
    assert.ok(counter.count(text.slice(from, next)) > max, `could extend ${end} → ${next}`);
  }
}

test("fitPrefix: 한도 이하인 가장 긴 앞부분(라틴 · 한글 · 이모지 · 결합 문자)", () => {
  const texts = ["word ".repeat(400), "한글 문장을 토큰으로 자른다. ".repeat(100), "😀👩\u200D👩\u200D👧\u200D👦👍🏽e\u0301\u1100\u1161\u11A8".repeat(60)];
  for (const text of texts) for (const max of [5, 17, 64, 300]) for (const from of [0, 7, 101]) assertMaximal(text, from, max, fakeCounter);
});

test("fitPrefix: 한 글자도 들어가지 않으면 코드 포인트 하나를 담는다", () => {
  assert.equal(fitPrefix("😀😀", 0, 1, fakeCounter), 2);
  assert.equal(fitPrefix("👩\u200D👧", 0, 1, fakeCounter), 2);
});

test("fitPrefix: end 와 추정값을 지킨다", () => {
  const text = "abcd ".repeat(100);
  assert.equal(fitPrefix(text, 0, 1000, fakeCounter, 50), 50);
  for (const guess of [1, 10, 100, 10_000]) assert.equal(fitPrefix(text, 0, 20, fakeCounter, text.length, guess), fitPrefix(text, 0, 20, fakeCounter));
});

test("fitSuffix: 뒷부분이 한도 이하이고 시작보다 뒤에서 시작한다", () => {
  const text = "alpha beta gamma delta ".repeat(20);
  const start = fitSuffix(text, 0, text.length, 10, fakeCounter);
  assert.ok(start > 0 && start < text.length);
  assert.ok(fakeCounter.count(text.slice(start)) <= 10);
  assert.ok(fakeCounter.count(text.slice(start - 1)) > 10);
  assert.equal(fitSuffix(text, 0, text.length, 0, fakeCounter), text.length);
  // 한도가 창 전체보다 커도 시작 위치 자체는 돌려주지 않는다.
  assert.ok(fitSuffix("abc def", 0, 7, 100, fakeCounter) > 0);
});

test("fitPrefix: Qwen3.5 카운터에서도 결과는 언제나 한도 이하", { skip: qwenHfCounter() ? false : "Qwen tokenizer.json 이 없다" }, () => {
  const counter = qwenHfCounter() as TokenCounter;
  const text = "데이터 기반 조사원은 청킹이 핵심이다. Chunking keeps context. 😀👍🏽 e\u0301 \u1100\u1161\u11A8 ".repeat(40);
  for (const max of [8, 16, 100, 511]) {
    for (let from = 0; from < text.length; from += 97) {
      const end = fitPrefix(text, from, max, counter);
      assert.ok(isBoundary(text, end) && counter.count(text.slice(from, end)) <= max);
    }
  }
});
