import assert from "node:assert/strict";
import test from "node:test";
import { emptyTally, type UsageEntry } from "dualcontext_domain/common";
import { texts } from "../../../i18n";
import { callLines, usageLines } from "./index";

const t = texts("en");
const entry = (kind: UsageEntry["kind"], model: string, input: number): UsageEntry => ({ ...emptyTally(), node: "n", stage: "writer", kind, server: "http://s/v1", model, calls: 1, input });

test("상세는 종류별이고 서버 · 모델을 따로 적는다", () => {
  const entries = [entry("chat", "chat-a", 10), entry("chat", "chat-b", 5), entry("embedding", "embed", 999)];
  const chat = usageLines("chat", entries, t).join("\n");
  assert.match(chat, /chat-a @ http:\/\/s\/v1/);
  assert.match(chat, /chat-b @ http:\/\/s\/v1/);
  assert.equal(chat.includes("embed"), false, "임베딩은 채팅 상세에 섞이지 않는다");
  assert.equal(chat.includes("999"), false);
  assert.match(usageLines("embedding", entries, t).join("\n"), /embed @ http:\/\/s\/v1[\s\S]*999/);
  assert.deepEqual(usageLines("embedding", [entries[0]], t), []);
});

test("서버 · 모델이 없는 옛 호출은 모른다고 적는다", () => {
  assert.match(callLines({ seq: 1, prompt: "", response: null, ms: 1, at: "" }, t).join("\n"), /\?/);
});
