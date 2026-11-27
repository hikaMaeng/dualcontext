/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoutingCheck, RoutingCheckRequest } from "dualcontext_domain/common";
import { check, context, fakeApi, flush, manualTimers } from "../store/fake";
import { CheckModel, pollFailureLimit } from "./store";

test("단계 · 반복 수를 바꾸면 받은 예상을 버리고, 반복은 1..5 로 자른다. 임베딩은 끌 수 없다", async () => {
  const api = fakeApi({ estimate: async () => ({ embeddingCalls: 4, chatCalls: 8, queries: 4 }) });
  const model = new CheckModel(context(api, manualTimers()));
  await model.loadEstimate();
  assert.equal(model.value.estimate?.chatCalls, 8);
  model.setRepeats(9);
  assert.equal(model.value.repeats, 5);
  assert.equal(model.value.estimate, null);
  model.setRepeats(0);
  assert.equal(model.value.repeats, 1);
  model.toggleStage("embedding");
  assert.deepEqual(model.value.stages, ["embedding", "llm"]);
  model.toggleStage("collect");
  assert.deepEqual(model.value.stages, ["embedding", "llm", "collect"]);
  model.toggleStage("llm");
  assert.deepEqual(model.value.stages, ["embedding", "collect"]);
});

test("시작하면 끝날 때까지 폴링하고, 요청에 단계 · 반복 · 기준 비교를 싣는다", async () => {
  const timers = manualTimers();
  const requests: RoutingCheckRequest[] = [];
  const states: RoutingCheck["status"][] = ["running", "done"];
  const api = fakeApi({
    startCheck: async (request: RoutingCheckRequest) => {
      requests.push(request);
      return check(5, "queued");
    },
    getCheck: async () => check(5, states.shift() ?? "done")
  });
  const model = new CheckModel(context(api, timers));
  model.setRepeats(3);
  await model.start();
  assert.equal(requests[0].repeats, 3);
  assert.deepEqual(requests[0].stages, ["embedding", "llm"]);
  assert.equal(requests[0].compareBaseline, true);
  assert.equal(model.value.status, "running");
  timers.runAll();
  await flush();
  assert.equal(model.value.current?.status, "running");
  assert.equal(timers.pending(), 1);
  timers.runAll();
  await flush();
  assert.equal(model.value.current?.status, "done");
  assert.equal(model.value.status, "done");
  assert.equal(timers.pending(), 0, "끝나면 폴링을 멈춘다");
});

test("취소하면 cancel 을 부르고 상태를 다시 읽는다", async () => {
  const calls: string[] = [];
  const api = fakeApi({
    startCheck: async () => check(9, "running"),
    cancelCheck: async (id: number) => {
      calls.push(`cancel:${id}`);
      return undefined;
    },
    getCheck: async () => check(9, "cancelled")
  });
  const model = new CheckModel(context(api, manualTimers()));
  await model.start();
  await model.cancel();
  assert.deepEqual(calls, ["cancel:9"]);
  assert.equal(model.value.current?.status, "cancelled");
});

test("폴링이 계속 실패하면 상한에서 멈춘다", async () => {
  const timers = manualTimers();
  let polls = 0;
  const api = fakeApi({
    startCheck: async () => check(3, "running"),
    getCheck: async () => {
      polls++;
      throw new Error("down");
    }
  });
  const model = new CheckModel(context(api, timers));
  await model.start();
  for (let i = 0; i < pollFailureLimit + 2; i++) {
    timers.runAll();
    await flush();
  }
  assert.equal(polls, pollFailureLimit);
  assert.equal(model.value.status, "failed");
  assert.equal(timers.pending(), 0);
});

test("기록을 읽으면 가장 최근 것을 보고, 다시 돌리기는 새 점검을 맨 앞에 둔다", async () => {
  const api = fakeApi({ listChecks: async () => [check(2, "done"), check(1, "done")], rerunCheck: async () => check(3, "done") });
  const model = new CheckModel(context(api, manualTimers()));
  await model.loadHistory();
  assert.equal(model.value.current?.id, 2);
  await model.rerun(2);
  assert.deepEqual(model.value.history.map((entry) => entry.id), [3, 2, 1]);
  model.select(1);
  assert.equal(model.value.current?.id, 1);
});

test("점검 대기열이 차면(429 check-queue-full) 실패가 아니라 queueFull 로 알리고, 다음 시도에서 지운다", async () => {
  let full = true;
  const api = fakeApi({
    startCheck: async () => {
      if (full) throw new Error('429 {"error":"check-queue-full","message":"busy"}');
      return check(4, "done");
    },
    rerunCheck: async () => Promise.reject(new Error("500 boom"))
  });
  const model = new CheckModel(context(api, manualTimers()));
  await model.start();
  assert.equal(model.value.queueFull, true);
  assert.equal(model.value.status, "idle");
  full = false;
  await model.start();
  assert.equal(model.value.queueFull, false);
  assert.equal(model.value.current?.id, 4);
  await model.rerun(4);
  assert.equal(model.value.status, "failed");
  assert.equal(model.value.queueFull, false);
});
