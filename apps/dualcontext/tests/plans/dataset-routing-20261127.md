# 시험 계획: 데이터셋 · 라우팅 작성 지원 배포본 검증(2026-11-27)

대상: 브랜치 `feat/dataset-routing` 커밋 `3e7b9cd` 를 `npm run deploy dualcontext` 로 올린 `http://127.0.0.1:18081`(컨테이너 `dualcontext`). 인수 기준은 [dataset-design.md](../../docs/dataset-design.md) 「단계와 인수 기준」 1~6 과 [routing-authoring-design.md](../../docs/routing-authoring-design.md) 「단계와 인수 기준」 R1~R4 의 문장을 원문 그대로 인용해 항목별로 판정한다(충족 · 부분 · 미충족 · 확인 불가).

운영 데이터가 있는 인스턴스다. 만드는 것은 이름을 `zz-verify-` 로 시작하고 끝나면 모두 지운다. 기존 조사원 · 라우터 · 설정 · 실행 로그는 고치지 않는다. 시작과 끝의 개수(조사원 · 데이터셋 · 프로시저 · 라우터 · 실행 로그 등)를 대조한다.

## 환경

* Windows 11, Docker Desktop. 브라우저는 전역 설치 Playwright(`npm root -g`/playwright)의 Chromium.
* 임베딩 · LLM 서버는 저장된 AI 서버 설정 그대로(`embeddinggemma2:mp`, `qwen36-35b`, `host.docker.internal:18180`). 닿지 않으면 보고만 하고 설정은 바꾸지 않는다.
* 볼륨의 `workspace` 는 호스트 `F:\dev` 의 읽기 전용 bind mount 다(사용자 파일은 고치지 않는다).

## 수단

| 기준 | 수단(외부 기준) |
| --- | --- |
| 1 설정: 토큰 저장 · 확인 · 삭제, 응답에 토큰 없음, `#aiserver` 이동 | 브라우저에서 가짜 토큰(`hf_zzverifyFAKE…`) 저장 · 연결 확인 · 지우기. 모든 `/api/admin` 응답 본문과 같은 시간대 컨테이너 로그에서 토큰 앞 18자를 찾는다. 원래 토큰이 있으면 건너뛴다 |
| 2 업로드 MD → 조사원 → 질의 결과에 청크 | API 로 MD 업로드 · 데이터셋 · 빌드 · 조사원 저장 뒤 실제 실행 1회(`/internal/augment`, light). 실행 기록과 응답 글에 고유 문구(`412 운용시간`)가 있는지 |
| 2 모든 청크 ≤ 최대 토큰 | 빌드 테이블의 `token_count` 최댓값(DB)과, 본문을 호스트의 `packages/tokenizer` 로 다시 센 값 |
| 2 재시작 후 빌드가 이어짐 | 폴더 빌드가 임베딩 중(저장한 벡터 ≥ 500)일 때 실행 중 run 0 을 확인하고 `docker restart dualcontext`. 같은 빌드 id 가 ready 로 끝나고 `(doc_id, chunk_index)` 중복이 없는지 |
| 2 기존 조사원 결과 불변 | 배포 전 결과가 없어 전후 비교는 못 한다. 옛 `config.table` 조사원이 그대로 등록 · 동작하는지만 본다 |
| 3 공개 HF 적재 · revision | `cornell-movie-review-data/rotten_tomatoes` validation, 행 상한 40. 빌드 revision 에 40자 sha |
| 3 비공개 HF | 토큰이 없으면 확인 불가 |
| 4 1,000개 이상 폴더 · 한 파일 수정 후 동기화 | `workspace/p4system/.deploy/integrated-release-20261118/raw-source-04437`(md 1,002개). 파일을 고칠 수 없어 대체: 처음 빌드에서 `UPSTREAM-HOLD.md` 를 제외 glob 으로 뺐다가 다시 넣고 동기화 → 새로 임베딩한 수 = 그 파일의 청크 수인지. 바뀐 것 없는 동기화는 전부 복사인지 |
| 5 · 6 | 문서 · 코드 근거와 등록 상태(기존 테이블 데이터셋 26개)만 확인 |
| R1 저장 없이 점검, 저장 값 · 임베딩 캐시 불변, 실제 라우팅과 임베딩 단계 일치 | 화면 점검 전후 `researchers` 행(설명 · 키워드 · 임베딩 캐시 컬럼) 해시 비교, 점검 결과 점수와 `POST /router/preview` 점수 비교 |
| R2 근거 | 화면 「설명 · 키워드 제안」 · 「생성」 결과의 근거 표시 |
| R3 전 · 후 기록, 로그 라벨 → 질의 세트 | 화면 개선 제안 · 재측정, 실행 상세 「라우팅 라벨」 → `GET /routing-queries` |
| R4 | 라우터 단계의 R4 옵션 표시와 기본 꺼짐. 비교 보고(`r4-compare.mjs`) 실행 여부 |

## 절차

```sh
B=http://127.0.0.1:18081
node test/20261127/dataset-routing/api-e2e.mjs $B counts      # 시작 개수
node test/20261127/dataset-routing/api-e2e.mjs $B md          # MD 업로드 → 데이터셋 → 빌드 → 토큰 감사 → 시험 검색 → 조사원
node test/20261127/dataset-routing/api-e2e.mjs $B run         # 실제 실행 1회
DATASET_FOLDER=workspace/p4system/.deploy/integrated-release-20261118/raw-source-04437 DATASET_FOLDER_HOLD=UPSTREAM-HOLD.md \
  node test/20261127/dataset-routing/api-e2e.mjs $B folder    # 폴더 · 재시작 · 동기화 2회
HEADLESS_BROWSER_PLAYWRIGHT_ROOT="$(npm root -g)/playwright" node test/20261127/dataset-routing/browser.mjs $B
#   절 선택: BROWSER_SECTIONS=settings,dataset,routing,label,r4(기본 전부). 폴더 빌드가 도는 동안 dataset 절의 빌드는 큐에서 기다리므로
#   settings,label,r4 를 먼저, dataset,routing 은 폴더 단계 뒤에 돌린다. routing 만 다시: BROWSER_RESEARCHER_ID=<조사원 id>
HF_REPO=cornell-movie-review-data/rotten_tomatoes HF_SPLIT=validation HF_ROWS=40 HF_TITLE='label {label}' HF_BODY='{text}' \
  node test/20261127/dataset-routing/api-e2e.mjs $B hf
node test/20261127/dataset-routing/api-e2e.mjs $B cleanup
node test/20261127/dataset-routing/api-e2e.mjs $B counts      # 끝 개수
node .codex/skills/headless-browser-test/scripts/run-headless-browser-test.mjs --url $B
```

만든 id 는 `test/20261127/dataset-routing/verify/state.json` 에 쌓이고 `cleanup` 이 그것만 지운다. 업로드 폴더는 지우는 API 가 없어 컨테이너 안에서 그 id 폴더만 지운다.

## 기대 결과

* 각 단계 스크립트의 `failed=0`, 브라우저 콘솔 · 페이지 오류 0, 번역 키(`*.label` · `*.button` …) 노출 0.
* 끝 개수 = 시작 개수(조사원 58 · 데이터셋 26 · 프로시저 98 · 라우터 3 · 실행 로그 294 · 빌드 기록은 지운 데이터셋과 함께 사라짐).

## 남길 기록

* `verify/api-*.json`(단계별 checks 와 원응답), `verify/browser.json`, `verify/shots/*.png`.
* 재시작 시각과 그 전후 빌드 개수, 컨테이너 로그(`docker logs --since`).

## 위치 계약(브라우저)

| 대상 | 선택자 |
| --- | --- |
| 설정 탭 | `role=tab` 이름 「AI 서버」 · 「허깅페이스」, 주소 `#settings/<tab>` |
| 토큰 | `data-testid=hf-token`, 상태 `hf-token-state[data-has-token]`, 확인 결과 `hf-verify-result [data-verify]`, 버튼 「저장」 · 「연결 확인」 · 「토큰 지우기」 |
| 데이터셋 카드 | `role=region` 「데이터」 · 「필드 매핑」 · 「청킹」 · 「임베딩」 · 「만들기」, 파일 입력 label 「올릴 파일 고르기」, `dataset-source-preview` · `dataset-chunking-result` · `dataset-token-distribution` · `dataset-embedding-dimensions` · `dataset-embedding-mrl` · `dataset-build-status`, `role=progressbar` 「적재 진행률」, `role=search` 「시험 검색」 · `dataset-search-hits` · `dataset-search-score` |
| 조사원 | `role=form` 「새 조사원」, label 「이름」 · 「설명」, 버튼 「저장」(폼의 마지막), `dataset-in-use` |
| 라우팅 카드 | `researcher-routing-card` 안 `role=region` 「점검 질의」 · 「임베딩 단계(자동)」 · 「점검(LLM · 수집)」 · 「개선」, `routing-query` · `routing-scores` · `routing-check-estimate-result` · `routing-improvement` |
| 실행 로그 라벨 | `#runs/<id>` 의 `role=region` 「라우팅 라벨」 안 항목의 「골랐어야 함」 |
| R4 | `#router` 의 `details[data-testid$="-r4"]`(`data-active`) |
