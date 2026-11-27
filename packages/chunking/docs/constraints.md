# 제약

## 소비자

| 표면 | 소비자 | 불변 조건 |
| --- | --- | --- |
| `chunkText` · 방식별 함수 | `apps/dualcontext` 서버 `datasets/chunk`(빌드 · 미리보기) | 모든 청크 `tokens + reservedTokens ≤ maxTokens`(none 제외, none 은 `oversized` 로 알림). 같은 입력 · 옵션 · 카운터면 같은 결과(빌드 재개가 `(doc_id, chunk_index)` 로 이어 간다) |
| `Chunk.start/end` | 빌드의 원문 보존 시험 | 원문 위치를 가리키고 본문 부분 = `input.slice(start, end)`. 겹침을 빼면 청크들이 원문의 공백 아닌 글자를 빠짐없이 덮는다(markdown 에서 버린 front matter 제외). 이웃이 겹치면 겹침 글 토큰 ≤ overlapTokens(minTokens 합치기 전) |
| 문자 경계 | 저장 글 | 서로게이트 쌍 가운데서 끊지 않는다. 글자 묶음(결합 문자 · ZWJ · 조합형 한글)은 묶음 하나가 몫에 들면 쪼개지 않는다 |
| 펜스 · 표 행 | recursive · markdown | 몫 안에 드는 코드 펜스 · 표 행 가운데에 청크 경계가 없다 |
| `createHfCounter` | 서버 `datasets/tokenizer` | 특수 토큰을 세지 않는다 |
| `TokenCounter` | `tokenizer` 패키지와 구조 호환 | `{ name, count }` 모양을 바꾸지 않는다 |

* 순수 함수다: 파일 · 네트워크 · 환경 변수를 읽지 않는다(`src/testing` 은 시험 전용).
* 옵션 몫(`maxTokens - reservedTokens`)은 8 이상이어야 한다(`minChunkBudget`).
* 비용은 문서 길이에 선형(글자당 카운터 작업량 약 2~15배, [시험](testing.md#측정-기록)).
* 서버 `dist` 는 node_modules 없는 esbuild 번들이므로 의존성은 번들 가능한 순수 JS 만 쓴다(`@huggingface/tokenizers` 번들 시험: 2026-11-27 WordPiece · Qwen BPE 통과, 같은 날 청킹 + WordPiece 카운터 번들을 node_modules 없는 폴더에서 실행 확인).
