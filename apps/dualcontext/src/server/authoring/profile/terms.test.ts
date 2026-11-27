import assert from "node:assert/strict";
import test from "node:test";
import { languageOf, languageShares, periodOf, topTerms } from "./terms.js";

test("용어: 조사를 떼고 흔한 말 · 숫자를 빼며 처음 본 표기로 센다", () => {
  const terms = topTerms(["Kubernetes 배포에서 Pod 재시작", "kubernetes 클러스터의 Pod 로그와 2024", "the and 그리고"], 5);
  assert.deepEqual(terms.slice(0, 2), [{ term: "Kubernetes", count: 2 }, { term: "Pod", count: 2 }]);
  assert.ok(terms.some((term) => term.term === "클러스터"), "「클러스터의」 → 「클러스터」");
  assert.ok(!terms.some((term) => ["the", "그리고", "2024"].includes(term.term)));
});

test("언어: 문자 체계 다수결, 한자 섞인 한국어는 ko, 라틴은 기능어로 가른다", () => {
  assert.equal(languageOf("大韓民國 헌법 제1조"), "ko");
  assert.equal(languageOf("東京の天気"), "ja");
  assert.equal(languageOf("今天天气很好"), "zh");
  assert.equal(languageOf("el precio de la vivienda en los barrios"), "es");
  assert.equal(languageOf("the price of housing"), "en");
  assert.equal(languageOf("12345"), null);
  assert.deepEqual(languageShares(["한국어 글", "또 한국어", "english text and more", "123"]), [{ code: "ko", share: 0.667 }, { code: "en", share: 0.333 }]);
});

test("시점: 여러 표기의 날짜에서 최소 · 최대, 없으면 null", () => {
  assert.deepEqual(periodOf(["2023.1 보고서", "2024-11-02 갱신", "2022년 3월 시작"]), { from: "2022-03", to: "2024-11-02" });
  assert.equal(periodOf(["날짜 없음 1234"]), null);
});
