// 의미 청킹(semantic)용 문장 임베더: chunking 패키지의 SentenceEmbedder 포트 구현.
// - 모델: 호출자가 준 클라이언트(빌드 · 미리보기 모두 datasetModel(..., { background: true }) 로 데이터셋 모델에 고정한 것). 문서 접두 문구를 붙인다(적재와 같은 공간).
// - 사용량: withUsage({ stage: "dataset-build", node: "dataset-chunking" }) — 장부에서 청크 임베딩(node 없음)과 청킹용 호출이 구분된다.
// - 벡터 캐시(내용 해시): 같은 모델 · 접두 · 글이면 다시 부르지 않는다(미리보기를 거듭 고칠 때, 미리보기 뒤 빌드, 재개한 빌드).
// 상태: vectorCache. 키 = sha256(모델 \0 접두 \0 글), 범위 = 프로세스(모든 데이터셋 · 미리보기 · 빌드 공유), 수명 = 프로세스 또는 밀려날 때까지,
//       상한 = 저장한 실수 총합 cacheFloatLimit(Float32Array, 약 32MB), 비우는 쪽 = 이 모듈(상한을 넘으면 가장 오래 쓰지 않은 것부터, Map 순서 LRU).
import { createHash } from "node:crypto";
import type { SentenceEmbedder } from "chunking";
import type { ModelClient } from "../../model/index.js";
import { withUsage } from "../../tokens/scope/index.js";

/** 캐시가 담는 실수 총합 상한(8M 개 × 4바이트 ≈ 32MB). 출발값, 측정값 아님. */
export const cacheFloatLimit = 8_000_000;

const vectorCache = new Map<string, Float32Array>();
let cachedFloats = 0;

const keyOf = (model: string, prefix: string, text: string) => createHash("sha256").update(model).update("\u0000").update(prefix).update("\u0000").update(text).digest("hex");

function remember(key: string, vector: Float32Array) {
  if (vector.length > cacheFloatLimit) return;
  const old = vectorCache.get(key);
  if (old) cachedFloats -= old.length;
  vectorCache.delete(key);
  vectorCache.set(key, vector);
  cachedFloats += vector.length;
  for (const [oldest, value] of vectorCache) {
    if (cachedFloats <= cacheFloatLimit) break;
    vectorCache.delete(oldest);
    cachedFloats -= value.length;
  }
}

/** 시험용: 캐시 비우기 · 크기. */
export const chunkVectorCache = {
  clear: () => {
    vectorCache.clear();
    cachedFloats = 0;
  },
  size: () => vectorCache.size,
  floats: () => cachedFloats
};

/** 이 임베더가 한 일. sent = 서버에 보낸 글, cached = 캐시에서 꺼낸 글, calls = 서버 요청 수. */
export type SentenceEmbedderStats = { sent: number; cached: number; calls: number };

/**
 * model: 데이터셋 모델에 고정한 클라이언트. modelName: 캐시 키에 쓰는 실제 모델 이름(resolvedModelName). prefix: 문서 접두 문구.
 * 임베딩 서버 오류는 그대로 던진다(빌드는 embeddingFailure 로 embedding 실패, 미리보기는 경고).
 */
export function createSentenceEmbedder(model: ModelClient, modelName: string, prefix: string): { embed: SentenceEmbedder; stats: SentenceEmbedderStats } {
  const stats: SentenceEmbedderStats = { sent: 0, cached: 0, calls: 0 };
  const embed: SentenceEmbedder = async (texts, signal) => {
    if (signal?.aborted) throw signal.reason ?? new Error("aborted");
    const keys = texts.map((text) => keyOf(modelName, prefix, text));
    const out: (Float32Array | undefined)[] = keys.map((key) => {
      const hit = vectorCache.get(key);
      if (hit) {
        // LRU: 쓴 것을 뒤로.
        vectorCache.delete(key);
        vectorCache.set(key, hit);
      }
      return hit;
    });
    const missing = out.flatMap((vector, index) => (vector ? [] : [index]));
    stats.cached += texts.length - missing.length;
    if (missing.length > 0) {
      const vectors = await withUsage({ stage: "dataset-build", node: "dataset-chunking" }, () => model.embed(missing.map((index) => `${prefix}${texts[index]}`)));
      stats.calls++;
      stats.sent += missing.length;
      if (vectors.length !== missing.length) throw new Error(`embedding server returned ${vectors.length} vectors for ${missing.length} inputs`);
      missing.forEach((index, k) => {
        const vector = Float32Array.from(vectors[k] as number[]);
        out[index] = vector;
        remember(keys[index], vector);
      });
    }
    return out.map((vector) => Array.from(vector as Float32Array));
  };
  return { embed, stats };
}
