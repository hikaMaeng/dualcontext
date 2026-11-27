// 청킹용 토크나이저 고르기(담당 A). builtin = 내장 Qwen3.5 BPE(tokens/counter 의 카운터), huggingface = 모델의 tokenizer.json(HF 클라이언트로 받음).
// 상태: 모델별 카운터 캐시. 키 = 모델 id, 범위 · 수명 = 프로세스, 상한 = 8개(넘으면 가장 오래 안 쓴 것을 버린다), 비우는 쪽 = 이 모듈.
import type { TokenCounter } from "chunking";
import type { DatasetTokenizer } from "dualcontext_domain/common";
import type { HfClient } from "../../huggingface/index.js";

/** 설정의 토크나이저 카운터. huggingface 인데 tokenizer.json 이 없거나 받을 수 없으면 오류(빌드 실패, 미리보기는 경고와 함께 builtin 으로 되돌리는 것은 호출자 몫). */
export async function counterFor(hf: HfClient, tokenizer: DatasetTokenizer, signal?: AbortSignal): Promise<TokenCounter> {
  throw new Error("not implemented: datasets/tokenizer/counterFor");
}

/** 카운터가 임베딩 모델의 토크나이저가 아니면 true(화면에 「근사치」). builtin 은 모델이 Qwen 계열이 아니면 근사치다. */
export function isApproximate(tokenizer: DatasetTokenizer, embeddingModel: string): boolean {
  throw new Error("not implemented: datasets/tokenizer/isApproximate");
}
