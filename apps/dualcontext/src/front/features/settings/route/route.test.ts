/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { legacySettingsHash, parseSettingsHash, settingsHash } from "./index";

test("설정 해시: 하위 탭을 읽고 모르는 값은 AI 서버", () => {
  assert.equal(parseSettingsHash("#settings/huggingface"), "huggingface");
  assert.equal(parseSettingsHash("#settings/ai-server"), "ai-server");
  assert.equal(parseSettingsHash("#settings"), "ai-server");
  assert.equal(parseSettingsHash("#settings/unknown"), "ai-server");
});

test("옛 주소 #aiserver 는 #settings/ai-server 로 보낸다", () => {
  assert.equal(legacySettingsHash("#aiserver"), settingsHash("ai-server"));
  assert.equal(legacySettingsHash("#settings/huggingface"), null);
  assert.equal(legacySettingsHash("#researchers"), null);
});
