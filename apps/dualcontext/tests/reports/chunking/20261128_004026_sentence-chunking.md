# 시험 보고: 문장 단위 청킹 · 선택형 의미 청킹(2026-11-28)

## 요구와 판정

요구(사용자 원문): "청킹시에 어느정도 오버랩을 하긴 해야할텐데 가장 좋은건 시멘틱 청킹으로 문장 중간에 끊어지지 않게 하는 걸 기본으로 유의미한 문단으로 분리하는데까지도 확장해볼 수 있다. 하지만 부하가 심하게 걸리니 알고리즘만으로 대응한다하더라도 문장단위는 보장할 수 있을 것이다."

| 기준 | 판정 | 근거(아래 절) |
| --- | --- | --- |
| A. 모델 호출 없이 recursive · markdown 의 청크 시작 · 끝이 문장(구조) 단위 경계 | 충족. 예외는 홀로 한도를 넘는 단위뿐이고 그 수를 `splitSentences` · 경고로 알린다 | 외부 기준 속성 시험, 실제 문서 비교의 「설명되지 않는 절단 0」 |
| A. 겹침도 문장 단위(온전한 문장, overlapTokens 이내, 2배 규칙, 문장 가운데 시작 금지) | 충족 | `chunk/sentence.test.ts` 겹침 시험, `assertChunkInvariants` |
| A. token 유지 · 「문장이 잘릴 수 있음」 안내 · 기본값 아님, none 불변, 표 행 경계 | 충족 | 화면 `dataset-chunking-token-note`, 서버 `chunk/index.test.ts` 표 형태 행 시험 |
| B. 선택형 semantic(기본 꺼짐, 임베딩 포트 · 분위수 · maxTokens · minTokens · 문장 경계 · 비용 안내 · 통계) | 충족(모의 임베더 시험 + 실제 임베딩 서버 1회) | 의미 청킹 절 |
| 기존 저장 설정이 그대로 읽힘 | 충족(`semantic` 생략 가능, 생략 시 출발값). 단 재귀 · 마크다운 청크 자체는 바뀌므로 재빌드하면 청크가 달라진다 | `chunk/index.test.ts` semantic 생략 시험, `docs/constraints.md` |
| 크롤러 청킹(`collect/crawler/chunk`) 불변 | 충족(파일 변경 없음) | `git diff --stat` |

하지 않은 것: `npm run deploy` · 운영 컨테이너 조작 · 헤드리스 브라우저 확인은 지시로 금지되어 하지 않았다(화면 변경은 타입 검사 · i18n 검사 · 화면 모델 단위 시험까지만 확인). 커밋은 통합자 몫이다.

## 환경

* 2026-11-28 00:0x ~ 00:5x KST, Windows 11 Pro · Node v26.4.0, 작업 트리 `F:\dev\dualcontext\.claude\worktrees\dataset-routing`(브랜치 `feat/dataset-routing`, 기준 HEAD `379903d`, 커밋 전 작업 트리).
* 토큰 카운터: 앱 내장 Qwen3.5 BPE(`tokenCounter()`, 이름 `qwen3.5`). 패키지 Qwen 시험은 허깅페이스 캐시 `Qwen/Qwen3.5-0.8B` `tokenizer.json`.
* DB 시험: 일회용 `ai4-lab/pgvector-ko:pg17` 컨테이너 `dschunk-pg`(127.0.0.1:55981), `DUALCONTEXT_TEST_DATABASE_URL=postgres://postgres:x@127.0.0.1:55981/postgres`, 앱 시험 `--test-concurrency=1`. 끝나고 지웠다.
* 실제 임베딩: 실행 중 인스턴스 `GET http://127.0.0.1:18081/api/admin/ai-server` 의 값(`http://host.docker.internal:18180/v1`, 모델 `embeddinggemma2:mp`)을 읽어 호스트에서 `http://127.0.0.1:18180/v1/embeddings` 로 직접 불렀다. 인스턴스 설정은 바꾸지 않았다.

## 실행한 검증

| 명령 | 결과 |
| --- | --- |
| `npm run build`(루트) | Tasks 4 successful |
| `npm run lint`(루트) | Tasks 7 successful, 오류 0 |
| `packages/chunking` `npm test` | tests 68 · pass 68 · fail 0 · skipped 0(37.9초) |
| `packages/dualcontext_domain` `npm test` | tests 153 · pass 153 |
| `packages/tokenizer` `npm test` | tests 4 · pass 4 |
| `apps/dualcontext` 전체 시험(DB 포함, 직렬) | tests 907 · pass 906 · fail 0 · skipped 1(기존 Windows 심볼릭 링크 시험: 관리자 권한 없이 파일 링크를 못 만듦), 225.9초 |
| `check-architecture.sh` · `check-compose.sh` · `check-docs.sh --include-apps` · `check-i18n.sh` | 넷 다 `status=ok violations=0`, 경고 0 |
| i18n 병합(`scratchpad/i18n/C1.json`, `--overwrite`) | add=19 change=2(`datasets.chunking.method.{recursive,token}.text`) errors=0 |

## 문장 경계(외부 기준)

* 손으로 적은 기대 단위 24표본(`packages/chunking/src/sentence/index.test.ts`): 약어 · 이니셜 · 소수 · 버전 · URL · 파일명 · 따옴표 · 괄호 · 말줄임 · 소문자 이어짐 · 한국어 · 띄어쓰기 누락 · CJK · 번호 목록 · 기호 목록 · 제목 · 표 · 펜스 · 대화 · 시 · 로그 · 마침표 없는 한국어 종결 줄 · PDF 접힌 줄(한 · 영) · 한 글자 표지. 모두 통과.
* 생성기 기준(분할기와 무관하게 생성기가 아는 실제 문장 시작, `randomProse`): 300씨앗 × 접기 {없음, 48, 60, 80칸} × 10문단에서 가짜 경계 0 · 놓친 경계 0(`20261128_004026/boundary-oracle.txt`).
* 청크 경계 속성 시험(`chunk/sentence.test.ts`): 같은 생성기로 recursive · markdown 의 모든 청크 시작 · 끝이 실제 문장 시작이거나 홀로 한도를 넘는 문장 안. 가짜 카운터 200씨앗, Qwen3.5 40씨앗 통과.

이 과정에서 반증된 가설과 고친 결함(기록):

1. 「짧은 줄 글 기준 폭 40칸」: 생성기 시험에서 두 줄짜리 접힌 문단 7곳을 가짜 경계로 만들었다 → 30칸(시 표본 23칸).
2. 접힌 줄이 「다. 다음」으로 시작하면 한글 목록 표지(「가. 」)로 오인해 가짜 경계 + 진짜 문장 끝 놓침 → 한 글자 표지는 앞 줄이 짧거나 마침표류로 끝날 때만, 목록 표지 판정은 논리 줄 시작에서만.
3. 하이픈 접힘 뒤 조각 「lt.」이 약어(lieutenant)와 겹쳐 문장 끝을 놓침 → 하이픈 접힘 뒤 낱말은 약어로 보지 않음. (생성기도 라틴 낱말 가운데를 하이픈 없이 접던 비현실적 동작을 고쳤다.)
4. 큰 표 행을 곧장 쉼표에서 자르면 변경 전보다 독립 판정 절단이 늘었다(`docs/api.md` 128/16: 52 → 153) → 몫을 넘는 단위 안에서는 「단위 안 문장 끝」 단계를 절보다 먼저(→ 35, 최종 28).
5. 마크다운에서 단위는 한도 안인데 제목 경로 접두 때문에 문장을 자른 곳 61곳(경로를 끄면 0) → 경로 때문에 문장을 더 자르게 되는 절은 경로를 붙이지 않음(→ 0).
6. 성능 회귀: 절마다 전체 경계 Set 을 만들어 markdown 0.5MB 424ms → 2MB 3647ms(카운터 작업량은 5.9 그대로라 기존 성능 시험이 못 잡음) → 이분 탐색(214ms → 846ms), 시간 비율 검사 추가.

## 변경 전 · 후 비교(실제 문서)

변경 전 코드는 `git archive 379903d packages/chunking/src` 로 꺼내 같은 프로세스에서 같은 입력 · 카운터로 돌렸다(git stash 쓰지 않음). 표본: `apps/dualcontext/docs/*.md` 17개(markdown 방식), `test/20261127/dataset-routing/acceptance/samples/out` 의 PDF 2개 · DOCX 1개(앱 파서 `parsePdf` · `parseDocx` 로 추출, recursive). 옵션: 512/64(출발값)와 128/16, minTokens 0, 제목 접두 켬. 시간은 5회 중앙값.

문장 중간 판정 두 가지:

* 분할기 판정: 새 `sentenceBoundaries` 경계가 아닌 청크 경계 수(전 · 후 모두 같은 잣대).
* 독립 판정: 분할기와 따로 만든 단순 규칙(앞 글자가 마침표류 · 한국어 종결 음절, 빈 줄 · 목록 · 제목 · 표 앞이면 깨끗함). 마침표 없는 번호 제목 뒤 · PDF 가 펼친 표 행 사이를 더럽다고 보는 오판이 있다(아래 PDF 3건이 그 예).

합계(원자료 `20261128_004026/compare.json`, 표 전체 `compare.md`):

| 한도/겹침 | 청크 합 전→후 | 분할기 판정 합 전→후 | 독립 판정 합 전→후 | 시간 합 ms 전→후 |
| --- | --- | --- | --- | --- |
| 512/64 | 393 → 388 | 89 → 5 | 83 → 6 | 99.7 → 107.5 |
| 128/16 | 1426 → 1336 | 994 → 340 | 759 → 183 | 179.6 → 163.8 |

* 변경 후 남은 분할기 판정 절단(512/64 의 5, 128/16 의 340)은 전부 홀로 한도를 넘는 단위 안이다: 그 위치를 품은 문장 단위가 한도 이하인 절단(「설명되지 않는 절단」) 0건, 제목 접두를 끈 측정에서도 0건(`compare-nohp.json`). 남은 것은 `docs/api.md` · `architecture.md` · `testing.md` 의 128토큰을 넘는 표 행 · 코드 블록이 대부분이다.
* PDF 128/16 의 독립 판정 3건(분할기 0)을 원문으로 확인했다: 「3. 점검 주기표」(마침표 없는 번호 제목) 뒤, PDF 가 셀 구분 없이 펼친 표 행 「…벨트 장력 점검」 / 「Water treatment dosing」 사이(끝 · 시작). 분할기 판단이 맞다.
* 최대 토큰은 모든 표본 · 설정에서 한도 이하(512/64 최대 512, 128/16 최대 128).
* 시간: 512/64 는 경계 계산 몫만큼 늘었고(+7.8%), 128/16 은 줄었다(청크 수가 줄어 묶기 탐색이 준다).

큰 문서(가짜 카운터, `perf.test.ts` 진단, 0.5MB → 2MB): markdown/token 406 → 1561ms(작업량 12.6 → 12.7), markdown/recursive 252 → 981ms(7.9 → 7.8), markdown/markdown 214 → 846ms(5.9 → 5.9), 한 문단/recursive 263 → 1063ms(8.6 → 8.6), 공백 없음/recursive 617 → 2433ms(12.2 → 12.2). Qwen3.5 `tokenizer.json` 1MB 마크다운: token 7921ms, recursive 5844ms, markdown 3398ms.

## 의미 청킹

모의 임베더(`packages/chunking/src/semantic/index.test.ts`): 주제 경계에서 나눔, 같은 창 글 한 번만(12단위 중 서로 다른 8글 → 요청 3 = ⌈8/3⌉), 결정성, maxTokens · 겹침 · minTokens, maxUnits 초과 · 3단위 미만 recursive(임베딩 0회), 취소 · 실패 · 개수 불일치 전달, 무작위 산문 × 무작위 벡터 60씨앗 불변 조건. 서버: 문장 임베더 캐시(두 번째 호출 2개 캐시 · 1개 전송) · 장부 꼬리표(`node=dataset-chunking`, `stage=dataset-build`, 항목 1) · 오류 · 취소, `chunkDocument` semantic · 옛 설정(semantic 생략), 미리보기 semantic(표본 3문서만 임베딩, 예상 추가 글 40 · 요청 5, 다시 미리보기하면 임베딩 서버 요청 0, 실패하면 `semantic-failed` + recursive 표본, recursive 의 `split-sentences` 경고).

실제 임베딩 서버 1회(`20261128_004026/semantic-live.json`, maxTokens 256 · 겹침 32 · 분위수 90 · 창 1, 각 표본을 두 번 돌려 결정성 확인):

| 표본 | 글자 | 문장 단위 | 임베딩 글 | 요청 | 첫 실행 시간 | 나눈 곳 | 문턱 | 청크(재귀 대비) | 문장 중간 절단 | 겹침 없는 청크 | 두 번 같음 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- |
| docs/overview.md | 4340 | 81 | 81 | 3 | 7172ms | 15 | 0.1346 | 22(13) | 0 | 1 | 예 |
| sample-chromium.pdf | 1115 | 27 | 27 | 1 | 2462ms | 3 | 0.1905 | 5(2) | 0 | 0 | 예 |

전체: 요청 8 · 글 216, 임베딩 서버 응답 시간 합 19295ms(이 측정은 패키지만 썼고 캐시가 없어 두 번째 실행도 서버를 불렀다). 즉 문장 하나당 임베딩 글 1개가 더해지고, 이 서버에서 약 89ms/글(19295 ÷ 216)이었다. 이 값이 화면 비용 안내의 근거다.

## 원자료

`apps/dualcontext/tests/reports/chunking/20261128_004026/`: `compare.mts`(측정, 같은 폴더 옆에 `old/` = `git archive 379903d packages/chunking/src` 를 풀어 두고 `apps/dualcontext` 에서 `node --import tsx compare.mts`, 제목 접두 끔은 `HP=0`), `table.mjs`, `compare.json` · `compare-nohp.json` · `compare.md`, `semantic-live.mts`(인자: 임베딩 주소 · 모델) · `semantic-live.json`, `boundary-oracle.ts` · `boundary-oracle.txt`.

## 배포본 헤드리스 확인

- 판: 커밋 381269b, `npm run deploy dualcontext` status=ok, health 200
- `test/20261128/chunking/browser.mjs`(저장하지 않는 읽기 전용): 9/9 통과. 원자료는 같은 폴더의 `browser.json` · 스크린샷
- 미리보기 API(`packages/chunking/docs`, 256/32): recursive 문장 중간 절단 0, 겹침 없는 청크 1
