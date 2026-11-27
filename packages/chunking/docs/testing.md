# 시험

`npm test`(패키지 폴더, 약 1분). 기준은 설계 문서 「청킹」 절과 [제약](constraints.md)의 불변 조건이다(`src/testing` 의 `assertChunkInvariants`).

| 파일 | 본다 |
| --- | --- |
| `src/chunk/index.test.ts` | 속성 시험: 고정 씨앗 무작위 마크다운(front matter · 제목 · 펜스 · 표 · 이모지 · ZWJ · 결합 악센트 · 조합형 한글 · 공백 없는 글) × 4방식 × 옵션 조합. 토큰 상한, 원문 보존(본문 = 원문 구간, 공백 아닌 글자 모두 덮음), 겹침 ≤ overlapTokens, 문자 경계, 한도 안 펜스 · 표 행 가운데에 경계 없음, 결정성. 가짜 카운터 160씨앗, Qwen3.5 `tokenizer.json` 24씨앗. minTokens 잔여 청크 조건, none 의 oversized, 옵션 검사 |
| `src/chunk/perf.test.ts` | 큰 문서 0.5MB → 2MB: 글자당 작업량(카운터가 센 글자 ÷ 입력 글자)이 늘지 않는다(이차 시간 회귀 방지). Qwen `tokenizer.json` 으로 1MB 시간 |
| `src/fit/index.test.ts` | 문자 경계 표, `fitPrefix` 가 가장 긴 앞부분(단조인 가짜 카운터), 추정값과 무관한 결과, `fitSuffix` |
| `src/markdown/index.test.ts` | front matter, 펜스 안 `#`, 제목 경로 접두(첫 청크 · 이후), 큰 펜스, 긴 경로 생략 |
| `src/tokenizers/huggingface/index.test.ts` | 손으로 만든 WordPiece · Unigram 고정 표본(`*.fixture.json`)의 토큰 수, 특수 토큰 미포함, 잘못된 JSON |

Qwen 시험은 `TOKENIZER_ORACLE_JSON` 또는 허깅페이스 캐시(`models--Qwen--Qwen3.5-0.8B`)의 `tokenizer.json` 이 없으면 건너뛴다.

## 측정 기록

2026-11-27, Windows 11 · Node 26.4.0, 가짜 카운터(정규식, O(n)), 기본 옵션(512 / 64):

| 문서 | 방식 | 1MB | 4MB | 작업량(1MB → 4MB) |
| --- | --- | --- | --- | --- |
| 마크다운 | token | 852ms | 3633ms | 12.7 → 12.7 |
| 마크다운 | recursive | 630ms | 2689ms | 9.3 → 9.3 |
| 마크다운 | markdown | 465ms | 2201ms | 6.8 → 6.9 |
| 한 문단 | recursive | 695ms | 2702ms | 10.6 → 10.7 |
| 공백 없음 | recursive | 1996ms | 6675ms | 14.6 → 14.6 |

Qwen3.5 `tokenizer.json`(`@huggingface/tokenizers`) 1MB 마크다운: token 10123ms, recursive 9662ms, markdown 5880ms. 앱의 내장 Qwen3.5 BPE 로 잰 4MB 기록은 앱 시험 `server/datasets/chunk/index.test.ts`.

변이 확인: 토큰 창의 추정 위치를 남은 글 끝으로 바꾸면(이분 탐색 상한 = 남은 글) 작업량이 50KB 129.4 → 200KB 476.8 로 길이에 비례해 커졌고, 원래 코드는 12.8 → 12.5 였다.
