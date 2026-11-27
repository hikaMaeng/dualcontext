# 구조

| 폴더 | 역할 |
| --- | --- |
| `src/types` | 계약 타입: `TokenCounter`, `ChunkOptions`, `Chunk`, `ChunkResult` |
| `src/chunk` | 기본값, 옵션 검사, 방식별 함수로 보내는 `chunkText` |
| `src/fit` | 토큰 한도에 맞는 문자 위치 이분 탐색(`fitPrefix`) |
| `src/none` | 없음: 입력 하나 = 청크 하나 |
| `src/token` | 토큰 고정 창 + 겹침 |
| `src/recursive` | 문단 → 문장 → 토큰 재귀 분할 |
| `src/markdown` | 제목 → 재귀, 코드 펜스 유지, 제목 경로 접두 |
| `src/tokenizers` | 외부 토크나이저 어댑터(`huggingface/`: `tokenizer.json` → `TokenCounter`) |

런타임 의존성은 `@huggingface/tokenizers`(순수 JS) 하나다. 다른 워크스페이스에 의존하지 않는다.