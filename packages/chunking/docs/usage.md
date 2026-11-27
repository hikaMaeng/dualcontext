# 사용

```ts
import { chunkText, defaultChunkOptions } from "chunking";
import { loadCounter } from "tokenizer";

const counter = loadCounter();
const { chunks } = chunkText(markdown, { ...defaultChunkOptions, method: "markdown" }, counter);
```

임베딩 모델의 토크나이저: 서버가 `tokenizer.json` 을 받아 `createHfCounter("BAAI/bge-m3", json)` 으로 만든다. 카운터는 모델마다 하나 만들어 재사용한다.
의미 청킹(비동기): 임베더는 글 배열을 같은 순서의 벡터로 바꾸는 함수다. 서버는 `datasets/chunk-embedder` 가 데이터셋 모델 · 문서 접두 · 캐시를 붙여 만든다.

```ts
import { chunkTextAsync, defaultChunkOptions, type SentenceEmbedder } from "chunking";

const embed: SentenceEmbedder = async (texts, signal) => myEmbeddingClient.embed(texts, { signal });
const result = await chunkTextAsync(text, { ...defaultChunkOptions, method: "semantic", semantic: { breakpointPercentile: 95, windowSentences: 1 } }, counter, embed, { signal });
// result.semantic: { units, embedInputs, embedCalls, breakpoints, threshold, fallback }
```

문장 단위 계측: 모든 결과의 `splitSentences` · `midSentenceCuts` · `noOverlapChunks` 를 미리보기 · 보고에 그대로 쓴다.
