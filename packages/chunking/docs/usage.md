# 사용

```ts
import { chunkText, defaultChunkOptions } from "chunking";
import { loadCounter } from "tokenizer";

const counter = loadCounter();
const { chunks } = chunkText(markdown, { ...defaultChunkOptions, method: "markdown" }, counter);
```

임베딩 모델의 토크나이저: 서버가 `tokenizer.json` 을 받아 `createHfCounter("BAAI/bge-m3", json)` 으로 만든다. 카운터는 모델마다 하나 만들어 재사용한다.