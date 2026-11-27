// 문장 단위 경계 시험. 정답(기대 단위)은 손으로 적었다: 요구된 경우(약어 · 소수 · 버전 · 번호 목록 · URL · 파일명 · 따옴표 · 괄호 닫힘 ·
// 말줄임 · CJK 마침표 · 마침표 없는 한국어 종결 줄 · 접힌 줄 · 목록 · 제목 · 표 · 대화 · 시 · 로그)마다 한 표본.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findAtoms } from "../structure/index.js";
import { countMidSentenceCuts, sentenceBoundaries } from "./index.js";

/** 경계로 나눈 단위들(앞뒤 공백 정리). 원문 위치는 그대로라서 이은 글은 원문의 공백 아닌 글자를 모두 담는다. */
function units(text: string): string[] {
  const cuts = sentenceBoundaries(text, 0, text.length, findAtoms(text, 0, text.length)).map((boundary) => boundary.at);
  const out: string[] = [];
  let start = 0;
  for (const p of [...cuts, text.length]) {
    out.push(text.slice(start, p).trim());
    start = p;
  }
  return out.filter((unit) => unit !== "");
}

const cases: [string, string, string[]][] = [
  ["영어 문장", "Chunks matter. They keep context! Do they? Yes.", ["Chunks matter.", "They keep context!", "Do they?", "Yes."]],
  ["약어", "Dr. Kim met Prof. Lee at 3 p.m. today. See Fig. 2 and e.g. the table, i.e. data. Smith et al. agreed. Next.", [
    "Dr. Kim met Prof. Lee at 3 p.m. today.",
    "See Fig. 2 and e.g. the table, i.e. data.",
    "Smith et al. agreed.",
    "Next."
  ]],
  ["이니셜", "J. R. R. Tolkien wrote it. Then he slept.", ["J. R. R. Tolkien wrote it.", "Then he slept."]],
  ["소수 · 버전 · URL · 파일명", "Pi is 3.14 and v1.2.3 shipped. Visit example.com/a.b or open data.csv now. Done.", [
    "Pi is 3.14 and v1.2.3 shipped.",
    "Visit example.com/a.b or open data.csv now.",
    "Done."
  ]],
  ["문장 끝의 URL", "Go to https://example.com. Then log in.", ["Go to https://example.com.", "Then log in."]],
  ["따옴표 · 괄호 닫힘", "He said \"Stop.\" Then he left. (It was late.) She agreed.", ["He said \"Stop.\"", "Then he left.", "(It was late.)", "She agreed."]],
  ["말줄임", "Wait... what happened? Well… Nothing. 그런데… 아무도 없었다.", ["Wait... what happened?", "Well…", "Nothing.", "그런데…", "아무도 없었다."]],
  ["소문자로 이어지면 문장 끝이 아니다", "It costs approx. five dollars. Fine.", ["It costs approx. five dollars.", "Fine."]],
  ["한국어 문장", "데이터를 나눈다. 청크가 핵심이다! 정말 그런가? 그렇다.", ["데이터를 나눈다.", "청크가 핵심이다!", "정말 그런가?", "그렇다."]],
  ["띄어쓰기 빠진 한국어 마침표", "끝났다.다음 일을 한다.", ["끝났다.", "다음 일을 한다."]],
  ["CJK 마침표", "这是第一句。这是第二句！第三句？日本語の文。次の文。", ["这是第一句。", "这是第二句！", "第三句？", "日本語の文。", "次の文。"]],
  ["줄 맨 앞 번호 목록", "1. 데이터를 읽는다\n2. 청크로 나눈다\n3. 임베딩한다", ["1. 데이터를 읽는다", "2. 청크로 나눈다", "3. 임베딩한다"]],
  ["기호 목록과 한 줄 안의 번호", "Steps:\n- read files\n- chunk them\nVersion 2. Then stop.", ["Steps:", "- read files", "- chunk them", "Version 2.", "Then stop."]],
  ["제목 · 문단", "# 개요\n청킹은 중요하다. 그래서 고친다.\n\n## 세부\n문장 단위로 자른다.", ["# 개요", "청킹은 중요하다.", "그래서 고친다.", "## 세부", "문장 단위로 자른다."]],
  ["표 행", "결과는 아래와 같다.\n| 방식 | 값 |\n| --- | --- |\n| 재귀 | 1. 2. 3 |\n끝.", ["결과는 아래와 같다.", "| 방식 | 값 |", "| --- | --- |", "| 재귀 | 1. 2. 3 |", "끝."]],
  ["코드 펜스는 안쪽에 경계가 없다", "설명이다.\n```ts\nconst a = 1. b;\nreturn a. c;\n```\n뒤 문장.", ["설명이다.", "```ts\nconst a = 1. b;\nreturn a. c;\n```", "뒤 문장."]],
  ["대화", "철수: 안녕\n영희: 반가워\n철수: 오늘 뭐 해", ["철수: 안녕", "영희: 반가워", "철수: 오늘 뭐 해"]],
  ["시(짧은 줄)", "죽는 날까지 하늘을 우러러\n한 점 부끄럼이 없기를\n잎새에 이는 바람에도\n나는 괴로워했다", [
    "죽는 날까지 하늘을 우러러",
    "한 점 부끄럼이 없기를",
    "잎새에 이는 바람에도",
    "나는 괴로워했다"
  ]],
  ["로그", "2026-11-27 10:00:01 INFO server started on port 8080 with workers\n2026-11-27 10:00:02 WARN slow query took 1200 ms in pool\n[worker-3] job done", [
    "2026-11-27 10:00:01 INFO server started on port 8080 with workers",
    "2026-11-27 10:00:02 WARN slow query took 1200 ms in pool",
    "[worker-3] job done"
  ]],
  ["마침표 없는 한국어 종결 줄(긴 줄)", "오늘 회의에서는 청킹 방식의 문제를 논의했고 결론적으로 문장 단위 보장이 반드시 필요하다고 판단했다\n다음 주까지 시험 결과를 정리해서 공유하기로 하였습니다\n끝", [
    "오늘 회의에서는 청킹 방식의 문제를 논의했고 결론적으로 문장 단위 보장이 반드시 필요하다고 판단했다",
    "다음 주까지 시험 결과를 정리해서 공유하기로 하였습니다",
    "끝"
  ]],
  ["PDF 접힌 줄(한국어, 낱말 가운데 접힘)", "데이터 기반 조사원은 문서를 청크로 나누어 임베딩하고 검색할 때 그 청크를 근거로 삼는\n다. 청크가 문장 가운데에서 끊기면 검색된 근거가 앞뒤 맥락 없이 잘려 답의 품\n질이 떨어진다. 그래서 문장 단위를 보장한다.", [
    "데이터 기반 조사원은 문서를 청크로 나누어 임베딩하고 검색할 때 그 청크를 근거로 삼는\n다.",
    "청크가 문장 가운데에서 끊기면 검색된 근거가 앞뒤 맥락 없이 잘려 답의 품\n질이 떨어진다.",
    "그래서 문장 단위를 보장한다."
  ]],
  ["PDF 접힌 줄(영어, 하이픈 · 공백 접힘)", "Retrieval quality depends on how documents are split into chunks for the em-\nbedding model, because a chunk that ends in the middle of a sentence loses\nits context. Sentence boundaries fix this.", [
    "Retrieval quality depends on how documents are split into chunks for the em-\nbedding model, because a chunk that ends in the middle of a sentence loses\nits context.",
    "Sentence boundaries fix this."
  ]],
  ["접힌 줄 뒤 짧은 줄은 일부러 끝낸 줄", "This paragraph is wrapped at a fixed width so the lines are long and\nthen it ends here\nShort heading line", ["This paragraph is wrapped at a fixed width so the lines are long and\nthen it ends here", "Short heading line"]],
  ["한 글자 목록 표지(앞 줄이 짧을 때)", "선택지:\n가. 재귀\n나. 의미", ["선택지:", "가. 재귀", "나. 의미"]]
];

for (const [name, text, expected] of cases) {
  test(`문장 단위: ${name}`, () => assert.deepEqual(units(text), expected));
}

test("경계는 원문 위치이며 다음 단위의 첫 글자를 가리킨다(원문 보존)", () => {
  const text = "  First one.  Second one.\n\n  Third.";
  const boundaries = sentenceBoundaries(text, 0, text.length, []);
  assert.deepEqual(boundaries, [
    { at: text.indexOf("Second"), paragraph: false },
    { at: text.indexOf("Third"), paragraph: true }
  ]);
});

test("countMidSentenceCuts: 문장 경계가 아닌 청크 시작 · 끝을 센다", () => {
  const text = "One two three. Four five six. Seven.";
  const boundaries = sentenceBoundaries(text, 0, text.length, []);
  const at = (word: string) => text.indexOf(word);
  assert.equal(countMidSentenceCuts(text, 0, text.length, [{ start: 0, end: at("Four") - 1 }, { start: at("Four"), end: text.length }], boundaries), 0);
  assert.equal(countMidSentenceCuts(text, 0, text.length, [{ start: 0, end: at("five") - 1 }, { start: at("five"), end: text.length }], boundaries), 2);
});
