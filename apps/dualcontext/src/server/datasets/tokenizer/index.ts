// 청킹용 토크나이저 고르기(담당 A). builtin = 내장 Qwen3.5 BPE(tokens/counter 의 카운터), huggingface = 모델의 tokenizer.json(HF 클라이언트로 받음).
// 상태: 모델별 카운터 캐시(`cache`). 키 = 모델 id(앞뒤 공백 제거), 범위 · 수명 = 프로세스, 상한 = CACHE_LIMIT 개(넘으면 가장 오래 안 쓴 것을 버린다),
// 비우는 쪽 = 이 모듈(상한 초과 · 받기 실패 때 지운다. 실패는 캐시에 남지 않으므로 다음 호출이 다시 받는다).
import { createHfCounter, type TokenCounter } from "chunking";
import type { DatasetTokenizer } from "dualcontext_domain/common";
import type { HfClient } from "../../huggingface/index.js";
import { tokenCounter } from "../../tokens/counter/index.js";

/** 모델별 카운터 캐시 상한. tokenizer.json 하나가 수 MB · 어휘 수십만이라 메모리를 아낀다. */
export const CACHE_LIMIT = 8;

/** 진행 중이거나 끝난 카운터 만들기. Map 의 순서가 최근 사용 순서다(쓸 때 지우고 다시 넣는다). */
const cache = new Map<string, Promise<TokenCounter>>();

/** 허깅페이스 카운터의 이름. 빌드 스냅샷의 tokenizer 와 미리보기 응답에 그대로 남는다. */
export const huggingFaceCounterName = (model: string) => `huggingface:${model}`;

/**
 * 설정의 토크나이저 카운터. huggingface 인데 tokenizer.json 이 없거나 받을 수 없으면 오류(빌드 실패, 미리보기는 경고와 함께 builtin 으로 되돌리는 것은 호출자 몫).
 * 같은 모델을 동시에 부르면 받기를 한 번만 한다. signal 로 끊으면 그 받기를 기다리던 다른 호출도 실패하고 캐시에서 빠진다.
 */
export async function counterFor(hf: HfClient, tokenizer: DatasetTokenizer, signal?: AbortSignal): Promise<TokenCounter> {
  if (tokenizer.kind === "builtin") return tokenCounter();
  const model = tokenizer.model.trim();
  if (model === "") throw new Error("huggingface tokenizer needs a model id");
  const cached = cache.get(model);
  if (cached) {
    cache.delete(model);
    cache.set(model, cached);
    return cached;
  }
  const pending = (async () => {
    const json = await hf.modelJson(model, "tokenizer.json", signal);
    if (json === null) throw new Error(`tokenizer.json not found for ${model}`);
    // tokenizer_config.json 은 선택이다(없거나 못 받아도 tokenizer.json 만으로 센다).
    const config = await hf.modelJson(model, "tokenizer_config.json", signal).catch(() => null);
    return createHfCounter(huggingFaceCounterName(model), json, config ?? undefined);
  })();
  cache.set(model, pending);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  pending.catch(() => {
    if (cache.get(model) === pending) cache.delete(model);
  });
  return pending;
}

/** 시험용: 캐시를 비운다. */
export function clearCounterCache(): void {
  cache.clear();
}

/** 모델 id 비교용: 소문자, ollama 식 `:tag` 제거. */
const normalizeModel = (model: string) => model.trim().toLowerCase().replace(/:[^/:]*$/, "");

/**
 * 카운터가 임베딩 모델의 토크나이저가 아니면 true(화면에 「근사치」). 임베딩 모델을 모르면(빈 문자열) 근사치다.
 * builtin 은 모델이 Qwen3.5 계열이 아니면 근사치다(Qwen3 · Qwen2.5 계열 임베딩 모델은 어휘가 달라 Qwen3.5 BPE 와 수가 다르다).
 * huggingface 는 tokenizer.model 과 임베딩 모델이 같으면 정확하다(대소문자 · `:tag` 무시, 한쪽에 소유자가 없으면 이름만 비교).
 */
export function isApproximate(tokenizer: DatasetTokenizer, embeddingModel: string): boolean {
  const embedding = normalizeModel(embeddingModel);
  if (embedding === "") return true;
  if (tokenizer.kind === "builtin") return !/qwen3[._-]?5/.test(embedding);
  const model = normalizeModel(tokenizer.model);
  if (model === embedding) return false;
  const name = (id: string) => id.slice(id.lastIndexOf("/") + 1);
  return !((!model.includes("/") || !embedding.includes("/")) && name(model) === name(embedding));
}
