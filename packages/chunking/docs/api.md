# API

| 내보내기 | 설명 |
| --- | --- |
| `chunkText(text, options, counter)` | `options.method` 에 맞는 방식으로 자른다 → `ChunkResult` |
| `chunkNone` · `chunkByTokens` · `chunkRecursive` · `chunkMarkdown` | 방식별 함수(같은 시그니처) |
| `defaultChunkOptions` | 출발값: recursive, 512 / 64, minTokens 0, 제목 접두 · front matter 제거 켬 |
| `chunkOptionsProblem(options)` | 성립하지 않는 옵션의 이유 또는 `null` |
| `fitPrefix(text, from, maxTokens, counter)` | `maxTokens` 이하인 가장 긴 앞부분의 끝 위치 |
| `createHfCounter(name, tokenizerJson, tokenizerConfig?)` | 허깅페이스 토크나이저 → `TokenCounter` |
| `TokenCounter` · `ChunkOptions` · `Chunk` · `ChunkResult` · `ChunkMethod` | [src/types/index.ts](../src/types/index.ts) |