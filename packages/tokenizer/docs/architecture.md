# 구조

| 폴더 | 역할 |
| --- | --- |
| `src/pretokenize` | 사전 분리 정규식 |
| `src/bpe` | 병합표와 병합 횟수 계산 |
| `src/counter` | 특수 토큰 · NFC · 조각 캐시를 묶은 카운터 |
| `src/asset` | 압축 자산을 읽어 카운터 생성 |
| `assets` | `qwen35.merges.gz`(병합 순서 · 특수 토큰) |
| `scripts` | `tokenizer.json` → 자산 변환 |

다른 워크스페이스에 의존하지 않고 런타임 의존성이 없다.
