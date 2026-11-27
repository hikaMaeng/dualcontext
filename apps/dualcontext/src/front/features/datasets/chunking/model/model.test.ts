/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { binRatio, intField, tokenHistogram } from "./index";

test("토큰 분포: 0 ~ 최대 토큰을 같은 폭으로 나누고 모든 표본을 센다", () => {
  const bins = tokenHistogram([10, 60, 120, 500, 512], 512, 4);
  assert.deepEqual(bins.map((bin) => [bin.from, bin.to]), [[0, 128], [128, 256], [256, 384], [384, 512]]);
  assert.equal(bins.reduce((sum, bin) => sum + bin.count, 0), 5);
  assert.deepEqual(bins.map((bin) => bin.count), [3, 0, 0, 2]);
  assert.ok(bins.every((bin) => !bin.over));
});

test("토큰 분포: 한도를 넘는 청크는 넘는 구간에 들어가고 over 로 표시된다", () => {
  const bins = tokenHistogram([100, 700], 512, 4);
  const last = bins[bins.length - 1];
  assert.ok(last.from >= 512 && last.over);
  assert.equal(last.count, 1);
});

test("토큰 분포: 표본이 비면 구간이 없다", () => {
  assert.deepEqual(tokenHistogram([], 512), []);
});

test("막대 비율은 가장 큰 구간 기준이다", () => {
  const bins = tokenHistogram([1, 1, 300], 512, 2);
  assert.equal(binRatio(bins[0], bins), 1);
  assert.equal(binRatio(bins[1], bins), 0.5);
});

test("숫자 입력란: 빈 글은 NaN", () => {
  assert.ok(Number.isNaN(intField("")));
  assert.equal(intField("64"), 64);
});
