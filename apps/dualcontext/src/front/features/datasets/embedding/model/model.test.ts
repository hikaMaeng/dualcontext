/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { datasetEmbeddingDefaults } from "dualcontext_domain/common";
import { mrlChoices, mrlRequired, positiveIntOrNull, withModel } from "./index";

test("MRL 선택지는 원본 미만이고 2,000 이하만 고른다", () => {
  assert.deepEqual(mrlChoices(768, null), [64, 128, 256, 384, 512]);
  assert.deepEqual(mrlChoices(4096, null), [64, 128, 256, 384, 512, 768, 1024, 1536, 2000]);
  assert.deepEqual(mrlChoices(null, null), []);
});

test("저장된 MRL 값이 표준 목록에 없어도 선택지에 남긴다", () => {
  assert.deepEqual(mrlChoices(768, 300), [64, 128, 256, 300, 384, 512]);
  assert.deepEqual(mrlChoices(null, 256), [256]);
});

test("원본이 2,000 을 넘을 때만 MRL 이 필요하다", () => {
  assert.equal(mrlRequired(2000), false);
  assert.equal(mrlRequired(2001), true);
  assert.equal(mrlRequired(null), false);
});

test("모델을 바꾸면 차원과 MRL 을 비우고, 같은 모델이면 그대로 둔다", () => {
  const measured = { ...datasetEmbeddingDefaults, model: "a", dimensions: 768, mrlDimensions: 256 };
  assert.equal(withModel(measured, "a"), measured);
  assert.deepEqual(withModel(measured, "b"), { ...measured, model: "b", dimensions: null, mrlDimensions: null });
});

test("숫자 입력란은 양의 정수만 받는다", () => {
  assert.equal(positiveIntOrNull("512"), 512);
  assert.equal(positiveIntOrNull(""), null);
  assert.equal(positiveIntOrNull("0"), null);
  assert.equal(positiveIntOrNull("1.5"), null);
});
