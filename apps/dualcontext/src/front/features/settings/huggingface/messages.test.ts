import assert from "node:assert/strict";
import { it } from "node:test";
import { verifyAlertKey } from "./messages";
import { RSC } from "./resource";

it("연결 확인 오류 코드별 경고 문구", () => {
  assert.equal(verifyAlertKey("no-token"), RSC.SETTINGS_HUGGINGFACE_NOTOKEN_ALERT);
  assert.equal(verifyAlertKey("invalid-token"), RSC.SETTINGS_HUGGINGFACE_INVALIDTOKEN_ALERT);
  assert.equal(verifyAlertKey("rate-limited"), RSC.SETTINGS_HUGGINGFACE_RATELIMITED_ALERT);
  assert.equal(verifyAlertKey("upstream"), RSC.SETTINGS_HUGGINGFACE_VERIFYFAILED_ALERT);
  assert.equal(verifyAlertKey(undefined), RSC.SETTINGS_HUGGINGFACE_VERIFYFAILED_ALERT);
});
