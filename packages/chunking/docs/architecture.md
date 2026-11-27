# 구조

| 폴더 | 역할 |
| --- | --- |
| `src/types` | 계약 타입: `TokenCounter`, `ChunkOptions`, `Chunk`, `ChunkResult` |
| `src/chunk` | 기본값, 옵션 검사(`chunkOptionsProblem`, `minChunkBudget`), 방식별 함수로 보내는 `chunkText` |
| `src/fit` | 토큰 한도에 맞는 문자 위치 탐색(`fitEnd` · `fitPrefix` · `fitSuffix`), 문자 경계(`boundary.ts`) |
| `src/structure` | 쪼개지 않을 덩어리: 코드 펜스 · 표 행(`findAtoms`) |
| `src/split` | 문단 → 줄 → 문장 → 낱말 → 토큰 창 재귀 분할(`splitPieces`) |
| `src/pack` | 조각을 한도까지 묶기 · 겹침(`packPieces` · `overlapStart`), 청크 글 만들기(`render.ts`), 작은 청크 합치기(`merge.ts`) |
| `src/none` | 없음: 입력 하나 = 청크 하나 |
| `src/token` | 토큰 고정 창 + 겹침 |
| `src/recursive` | split + pack(접두 없음) |
| `src/markdown` | front matter · 제목 절(`sections.ts`) → 절마다 split + pack, 제목 경로 접두 |
| `src/tokenizers` | 외부 토크나이저 어댑터(`huggingface/`: `tokenizer.json` → `TokenCounter`) |
| `src/testing` | 시험 전용 도구(가짜 카운터, 무작위 문서, 불변 조건 검사). 패키지 진입점에서 내보내지 않는다 |

흐름: `chunkText` → 방식 함수 → (`recursive` · `markdown`) `findAtoms` → `splitPieces` → `packPieces` → `mergeSmall`. 모든 크기 판단은 `render`(정리 + 접두)가 만든 **최종 글**의 토큰 수로 한다.

런타임 의존성은 `@huggingface/tokenizers`(순수 JS) 하나다. 다른 워크스페이스에 의존하지 않는다.
