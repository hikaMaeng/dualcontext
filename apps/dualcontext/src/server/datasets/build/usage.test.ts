import assert from "node:assert/strict";
import test from "node:test";
import { emptyTally, type RunUsage, type UsageEntry } from "dualcontext_domain/common";
import { ModelNotConfigured } from "../../model/index.js";
import { maxRequests } from "../../tokens/ledger/index.js";
import { EmbeddingDimensionsMismatch } from "../embedding/index.js";
import { SourceError } from "../sources/index.js";
import { BuildError, embeddingFailure, errorCodeOf } from "./errors.js";
import { mergeUsage } from "./usage.js";

const entry = (model: string, calls: number): UsageEntry => ({ node: "query", stage: "dataset-build", kind: "embedding", server: "s", model, ...emptyTally(), calls, input: calls * 10 });
const usage = (entries: UsageEntry[], requests: number): RunUsage => ({
  tokenizer: "qwen",
  entries,
  requests: Array.from({ length: requests }, (_, index) => ({ ...entries[0]!, seq: index + 1, at: "", ok: true, source: "estimate", input: 1, output: 0, reasoning: 0, estimatedInput: 1, estimatedOutput: 0, ms: 0 }) as unknown as RunUsage["requests"][number]),
  droppedRequests: 0,
  materials: [],
  contexts: {},
  context: null
});

test("재개 사용량 합치기: 같은 꼬리표는 더하고 다른 모델은 따로, 요청 기록은 장부 상한까지 잇고 넘친 것은 센다", () => {
  const merged = mergeUsage(usage([entry("m", 3)], 3), usage([entry("m", 2), entry("n", 1)], 2));
  assert.deepEqual(merged.entries.map((item) => [item.model, item.calls, item.input]), [["m", 5, 50], ["n", 1, 10]]);
  assert.equal(merged.requests.length, 5);
  assert.equal(mergeUsage(null, usage([entry("m", 1)], 1)).entries[0]!.calls, 1);
  const big = mergeUsage(usage([entry("m", maxRequests)], maxRequests), usage([entry("m", 7)], 7));
  assert.equal(big.requests.length, maxRequests);
  assert.equal(big.droppedRequests, 7);
  assert.equal(big.entries[0]!.calls, maxRequests + 7);
});

test("빌드 오류 코드: 출처 코드는 그대로, 임베딩 오류는 감싸고, 모르는 것은 internal", () => {
  assert.equal(errorCodeOf(new SourceError("insufficient-storage", 507, "x")), "insufficient-storage");
  assert.equal(errorCodeOf(new BuildError("chunk-limit", "x")), "chunk-limit");
  assert.equal(errorCodeOf(new ModelNotConfigured("x")), "model-not-configured");
  assert.equal(errorCodeOf(new Error("db down")), "internal");
  assert.equal(errorCodeOf(embeddingFailure(new Error("502 bad gateway"))), "embedding");
  assert.equal(errorCodeOf(embeddingFailure(new EmbeddingDimensionsMismatch("x"))), "embedding-dimensions");
  assert.equal(errorCodeOf(embeddingFailure(new ModelNotConfigured("x"))), "model-not-configured");
  const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
  assert.equal(embeddingFailure(abort), abort);
});
