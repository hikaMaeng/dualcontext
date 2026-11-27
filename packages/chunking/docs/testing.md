# 시험

`npm test`(패키지 폴더, 약 40초). 기준은 설계 문서 「청킹」 절과 [제약](constraints.md)의 불변 조건이다(`src/testing` 의 `assertChunkInvariants`).

| 파일 | 본다 |
| --- | --- |
| `src/chunk/index.test.ts` | 속성 시험: 고정 씨앗 무작위 마크다운(front matter · 제목 · 펜스 · 표 · 이모지 · ZWJ · 결합 악센트 · 조합형 한글 · 공백 없는 글) × 4방식 × 옵션 조합. 토큰 상한, 원문 보존(본문 = 원문 구간, 공백 아닌 글자 모두 덮음), 겹침 규칙, 문장 단위(경계가 아니면 홀로 몫을 넘는 단위 안), 문자 경계, 한도 안 펜스 · 표 행 가운데에 경계 없음, 결정성. 가짜 카운터 160씨앗, Qwen3.5 `tokenizer.json` 24씨앗. minTokens 잔여 청크 조건, none 의 oversized, 옵션 검사 |
| `src/chunk/sentence.test.ts` | 문장 단위 외부 기준: 생성기가 아는 실제 문장 시작(`randomProse`, 한/영, PDF 처럼 48 · 60 · 80칸에서 접은 줄 포함 — 라틴은 공백 · 하이픈, 한글 · 한자는 낱말 가운데서 접음)과 청크 경계를 대조(가짜 카운터 200씨앗, Qwen 40씨앗). 겹침(온전한 문장, 2배 규칙, 겹침 0 수), 긴 문장만 자름(`splitSentences` · `midSentenceCuts`), token 방식의 절단 수 |
| `src/sentence/index.test.ts` | 손으로 적은 기대 단위 24표본: 약어 · 이니셜 · 소수 · 버전 · URL · 파일명 · 따옴표 · 괄호 · 말줄임 · 소문자 이어짐 · 한국어 · 띄어쓰기 누락 · CJK · 번호 목록 · 기호 목록 · 제목 · 표 · 펜스 · 대화 · 시 · 로그 · 마침표 없는 한국어 종결 줄 · PDF 접힌 줄(한/영) · 한 글자 표지 |
| `src/semantic/index.test.ts` | 의미 청킹(모의 임베더): 주제 경계에서 나눔, 같은 글 한 번만 · batchSize, 결정성, maxTokens · 겹침 · minTokens, maxUnits · 3개 미만 recursive, 취소 · 실패 · 개수 불일치, 무작위 산문 × 무작위 벡터 속성 시험 60씨앗, 거리 · 분위수 |
| `src/chunk/perf.test.ts` | 큰 문서 0.5MB → 2MB: 글자당 작업량(카운터가 센 글자 ÷ 입력 글자)이 늘지 않고, 시간이 7배를 넘지 않는다(카운터 밖 이차 비용 회귀 방지). Qwen `tokenizer.json` 으로 1MB 시간 |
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

2026-11-28(문장 단위 변경 뒤), 같은 기계 · Node, 가짜 카운터, 기본 옵션, 0.5MB → 2MB(`perf.test.ts` 진단):

| 문서 | 방식 | 0.5MB | 2MB | 작업량 |
| --- | --- | --- | --- | --- |
| 마크다운 | token | 406ms | 1561ms | 12.6 → 12.7 |
| 마크다운 | recursive | 252ms | 981ms | 7.9 → 7.8 |
| 마크다운 | markdown | 214ms | 846ms | 5.9 → 5.9 |
| 한 문단 | recursive | 263ms | 1063ms | 8.6 → 8.6 |
| 공백 없음 | recursive | 617ms | 2433ms | 12.2 → 12.2 |

Qwen3.5 `tokenizer.json` 1MB 마크다운: token 7921ms, recursive 5844ms, markdown 3398ms. 이 변경 중 잡은 회귀: 절마다 전체 경계 Set 을 만들던 코드에서 markdown 0.5MB 424ms → 2MB 3647ms(작업량 5.9 그대로)였고 이분 탐색으로 바꾼 뒤 위 값이다. 변경 전후 실제 문서 비교: 앱 `tests/reports/chunking/`.
