# 제약

## 소비자

| 표면 | 소비자 | 불변 조건 |
| --- | --- | --- |
| `chunkText` · 방식별 함수 | `apps/dualcontext` 서버 `datasets/build`, `admin/dataset-sources`(미리보기) | 모든 청크 `tokens + reservedTokens ≤ maxTokens`(none 제외, none 은 `oversized` 로 알림). 같은 입력 · 옵션 · 카운터면 같은 결과(빌드 재개가 `(doc_id, chunk_index)` 로 이어 간다) |
| `Chunk.start/end` | 빌드의 원문 보존 시험 | 원문 위치를 가리킨다. 겹침을 빼면 청크들이 원문(공백 정리 제외)을 빠짐없이 덮는다 |
| `createHfCounter` | 서버 `datasets/embedding`(모델 토크나이저) | 특수 토큰을 세지 않는다 |
| `TokenCounter` | `tokenizer` 패키지와 구조 호환 | `{ name, count }` 모양을 바꾸지 않는다 |

* 순수 함수다: 파일 · 네트워크 · 환경 변수를 읽지 않는다.
* 서버 `dist` 는 node_modules 없는 esbuild 번들이므로 의존성은 번들 가능한 순수 JS 만 쓴다(`@huggingface/tokenizers` 번들 시험: 2026-11-27 WordPiece · Qwen BPE 통과).