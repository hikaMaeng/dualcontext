# 사용

```ts
import { loadCounter } from "tokenizer";
const counter = loadCounter();
counter.count("안녕하세요");
```

카운터는 프로세스에서 하나만 만들어 오래 쓴다(생성에 수백 ms). 번들하는 앱은 자산 파일을 함께 복사하고 `loadCounter(url)` 로 위치를 넘긴다.

다른 모델의 자산 만들기:

```sh
node scripts/build-asset.mjs <tokenizer.json> <이름> assets/<이름>.merges.gz
```
