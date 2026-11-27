# API

| 내보내기 | 설명 |
| --- | --- |
| `chunkText(text, options, counter)` | 옵션을 검사하고(성립하지 않으면 던짐) `options.method` 에 맞는 방식으로 자른다 → `ChunkResult`. 공백뿐인 글은 청크 0개 |
| `chunkNone` · `chunkByTokens` · `chunkRecursive` · `chunkMarkdown` | 방식별 함수(같은 시그니처, 옵션 검사 없음) |
| `defaultChunkOptions` | 출발값: recursive, 512 / 64, minTokens 0, 제목 접두 · front matter 제거 켬, reservedTokens 0 |
| `chunkOptionsProblem(options)` | 성립하지 않는 옵션의 이유(영문) 또는 `null`. 정수 · 불리언 형식, `maxTokens - reservedTokens ≥ minChunkBudget`, `overlapTokens < 몫`, `minTokens ≤ 몫`(none 은 형식과 몫만) |
| `minChunkBudget` | 청크 몫의 하한 8 |
| `fitPrefix(text, from, maxTokens, counter, end?, guess?)` | `maxTokens` 이하인 가장 긴 앞부분의 끝 위치(글자 경계). 한 글자도 안 들어가면 코드 포인트 하나 |
| `fitSuffix(text, start, end, maxTokens, counter)` | `maxTokens` 이하인 가장 긴 뒷부분의 시작(> start). 없으면 `end` |
| `createHfCounter(name, tokenizerJson, tokenizerConfig?)` | 허깅페이스 토크나이저(BPE · WordPiece · Unigram) → `TokenCounter`. 특수 토큰을 더하지 않는다. `model` 없는 JSON 은 던진다 |
| `TokenCounter` · `ChunkOptions` · `Chunk` · `ChunkResult` · `ChunkMethod` | [src/types/index.ts](../src/types/index.ts) |

`Chunk`: `text` 는 저장 · 임베딩할 글(markdown 은 제목 경로 접두 포함), `start` · `end` 는 그 본문 부분의 원문 위치(앞뒤 공백 정리 뒤, token 방식은 정리 없음), `tokens` 는 `text` 의 토큰 수, `headings` 는 markdown 의 제목 경로.
