# API

| 내보내기 | 설명 |
| --- | --- |
| `chunkText(text, options, counter)` | 옵션을 검사하고(성립하지 않으면 던짐) `options.method` 에 맞는 방식으로 자른다 → `ChunkResult`. 공백뿐인 글은 청크 0개. `semantic` 은 던진다(임베딩이 필요) |
| `chunkTextAsync(text, options, counter, embed?, control?)` | 모든 방식. `semantic` 이면 `embed` 가 있어야 하고 결과에 `semantic` 계측이 붙는다(`SemanticChunkResult`). 다른 방식은 `chunkText` 와 같다 |
| `chunkNone` · `chunkByTokens` · `chunkRecursive` · `chunkMarkdown` | 방식별 함수(같은 시그니처, 옵션 검사 없음) |
| `chunkSemantic(text, options, counter, embed, control?)` | 의미 청킹(비동기, 옵션 검사 없음). `control`: `signal` · `batchSize`(기본 32) · `maxUnits`(기본 4,000, 넘으면 recursive) |
| `semanticInputEstimate(text, options, counter, maxUnits?)` | 임베딩 없이 센 문서 하나의 청킹용 임베딩 글 수 상한(= 문장 단위 수). recursive 로 처리될 문서는 0 |
| `defaultSemanticOptions` · `semanticLimits` · `semanticOptionsProblem` · `defaultMaxUnits` · `defaultEmbedBatch` | 의미 청킹 출발값(분위수 95, 창 1), 범위(분위수 50~99, 창 0~3), 검사, 상한 |
| `defaultChunkOptions` | 출발값: recursive, 512 / 64, minTokens 0, 제목 접두 · front matter 제거 켬, reservedTokens 0 |
| `chunkOptionsProblem(options)` | 성립하지 않는 옵션의 이유(영문) 또는 `null`. 정수 · 불리언 형식, `maxTokens - reservedTokens ≥ minChunkBudget`, `overlapTokens < 몫`, `minTokens ≤ 몫`(none 은 형식과 몫만), semantic 이면 `semantic` 범위 |
| `minChunkBudget` | 청크 몫의 하한 8 |
| `sentenceBoundaries(text, from, to, atoms)` | 문장 단위 경계(다음 단위 첫 글자 위치, `paragraph` 표시). 규칙: [내부](internals.md#문장-경계) |
| `countMidSentenceCuts(text, from, to, chunks, boundaries)` | 문장 단위 경계가 아닌 청크 시작 · 끝의 수 |
| `findAtoms(text, from, to)` | 쪼개지 않을 덩어리(코드 펜스 · 표 행) |
| `fitPrefix(text, from, maxTokens, counter, end?, guess?)` | `maxTokens` 이하인 가장 긴 앞부분의 끝 위치(글자 경계). 한 글자도 안 들어가면 코드 포인트 하나 |
| `fitSuffix(text, start, end, maxTokens, counter)` | `maxTokens` 이하인 가장 긴 뒷부분의 시작(> start). 없으면 `end` |
| `createHfCounter(name, tokenizerJson, tokenizerConfig?)` | 허깅페이스 토크나이저(BPE · WordPiece · Unigram) → `TokenCounter`. 특수 토큰을 더하지 않는다. `model` 없는 JSON 은 던진다 |
| `TokenCounter` · `ChunkOptions` · `Chunk` · `ChunkResult` · `ChunkMethod` · `SemanticOptions` · `SentenceEmbedder` · `SemanticControl` · `SemanticStats` · `SemanticChunkResult` | [src/types/index.ts](../src/types/index.ts) |

`Chunk`: `text` 는 저장 · 임베딩할 글(markdown 은 제목 경로 접두 포함), `start` · `end` 는 그 본문 부분의 원문 위치(앞뒤 공백 정리 뒤, token 방식은 정리 없음), `tokens` 는 `text` 의 토큰 수, `headings` 는 markdown 의 제목 경로.

`ChunkResult`: `chunks`, `oversized`(none 의 한도 초과), `splitSentences`(홀로 몫을 넘어 가운데를 자른 문장 단위 수), `midSentenceCuts`(문장 단위 경계가 아닌 청크 경계 수, token 은 고정 창이라 클 수 있음), `noOverlapChunks`(겹침을 설정했는데 앞 청크와 겹치지 않는 청크 수, markdown 은 절 안에서만 센다).

`SentenceEmbedder`: `(texts, signal?) => Promise<number[][]>`. 같은 순서 · 같은 개수의 벡터를 돌려주고 실패하면 던진다. 접두 문구 · 모델 · 캐시는 구현 몫이다.

`SemanticStats`: `units`, `embedInputs`(보낸 서로 다른 글), `embedCalls`, `breakpoints`, `threshold`(거리 문턱), `fallback`(`too-many-units` · `too-few-units` · null).
