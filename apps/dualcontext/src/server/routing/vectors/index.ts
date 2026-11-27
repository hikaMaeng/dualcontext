// 라우팅 벡터의 메모리 캐시. DB 의 조사원 행(embedding · embedding_key)에 쓰지 않는 계산이 여기를 지난다:
// R4 글(embeddingText · 예시 질의)과 작성 점검의 초안 벡터.
import { createHash } from "node:crypto";
import type { ModelClient } from "../../model/index.js";

/** 임베딩 캐시 키. routing/index 의 DB 캐시(embedding_key)와 같은 규칙이다: 모델이나 글이 바뀌면 키가 달라진다. */
export const embeddingKey = (model: string, text: string): string => createHash("sha1").update(`${model}\n${text}`).digest("hex");

export type TextVectorCache = {
  /** 글마다 벡터(입력 순서). 캐시에 없는 글만 한 번의 embed 호출로 계산한다. */
  vectors: (model: ModelClient, texts: string[]) => Promise<number[][]>;
  size: () => number;
};

/**
 * 상태: 글 벡터 캐시. 키 = embeddingKey(임베딩 모델, 글), 범위 · 수명 = 이 캐시를 가진 모듈(프로세스), 상한 = limit 개
 * (넘으면 가장 오래 쓰지 않은 것부터 지운다), 비우는 쪽 = 이 캐시(상한 초과 시). 모델이 바뀌면 키가 달라 옛 항목은 밀려난다.
 */
export function createTextVectorCache(limit: number): TextVectorCache {
  const entries = new Map<string, number[]>();
  return {
    async vectors(model, texts) {
      if (texts.length === 0) return [];
      const name = (await model.settings()).embedding.model;
      const keys = texts.map((text) => embeddingKey(name, text));
      const missing = [...new Set(keys.filter((key) => !entries.has(key)))];
      if (missing.length > 0) {
        const firstText = new Map<string, string>();
        keys.forEach((key, index) => {
          if (!firstText.has(key)) firstText.set(key, texts[index]);
        });
        const fresh = await model.embed(missing.map((key) => firstText.get(key) as string));
        missing.forEach((key, index) => entries.set(key, fresh[index]));
      }
      const out = keys.map((key) => {
        const vector = entries.get(key) as number[];
        // 최근에 쓴 것을 뒤로 보낸다(Map 은 넣은 순서를 지킨다).
        entries.delete(key);
        entries.set(key, vector);
        return vector;
      });
      while (entries.size > limit) entries.delete(entries.keys().next().value as string);
      return out;
    },
    size: () => entries.size
  };
}

/** 실제 라우팅의 R4 글 벡터 캐시(프로세스에 하나, 상한 4096). */
export const routingTextVectors = createTextVectorCache(4096);
