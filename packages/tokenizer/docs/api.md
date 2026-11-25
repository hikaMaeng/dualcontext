# API

| 내보내기 | 설명 |
| --- | --- |
| `loadCounter(asset?)` | 자산(기본 `defaultAsset`)을 읽어 `TokenCounter` 를 만든다 |
| `createCounter({ name, merges, specials })` | 병합 순서 배열로 직접 만든다 |
| `TokenCounter` | `{ name, count(text) }`. `count` 는 대화 템플릿 · BOS 를 더하지 않는다 |
| `defaultAsset` | 패키지 자산의 URL |
| `tokenizer/assets/qwen35.merges.gz` | 번들하는 앱이 자산을 복사할 때 쓰는 경로 |
