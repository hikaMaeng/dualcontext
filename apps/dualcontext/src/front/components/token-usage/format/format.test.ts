import assert from "node:assert/strict";
import test from "node:test";
import { compactCount, flow } from "./index.js";

test("줄임 표기는 단위 경계에서 자리수가 흔들리지 않는다", () => {
  assert.deepEqual([0, 999, 1000, 9949, 9950, 34_400, 999_499, 999_500, 12_300_000].map(compactCount), ["0", "999", "1.0k", "9.9k", "10k", "34k", "999k", "1.0M", "12M"]);
  assert.equal(flow(1500, 20), "↑1.5k ↓20");
});
