# 테스트

## 단위

```sh
npm run test --workspaces
```

* `src/server/app.test.ts`: 헬스(DB 정상 · 장애 503).
* 컨텍스트 예산([context-budget](context-budget.md)): 도메인 `server/budget`(몫 · 상한 계산: 부모가 여럿 · 작은 창 · 바닥 · 보강 몫), `server/fit`(맞추기: 그대로 · 중복 제거 · 모델 축약 · 새 수 지어내면 재요청 · 덜어내기 · 모델 실패 · 자료 순환 줄이기 · 표기 추출), `server/plan/index.test.ts`(만들기 전에 상한을 정해 `ref` · 아이템에 싣는다). 앱 `budget/`(기록 상한), `fit/`(어댑터: 보고 · 축약 호출 기록), `plan/ports`(상한 초과 시 줄임 · 중첩 섹션 · `prepare` 의 몫), `augment`(classic 상한 · 크기 인자 · 이미 작으면 모델을 안 부름), `model`(호출 전 창 검사), `mcp/.../envelope`(`size=` · `note:`). 계획 · 보고서: `tests/plans/context-budget-20261125.md`.
* 토큰 구성([token-composition](token-composition.md))과 창 기준 최소 상한: 도메인 `common/model/composition`(범위 · 비중 · 라우터 효과 · 번호 파싱), 앱 `admin/runs/composition`, `tokens/ledger`(판정 기록 · 갈래별 합계), `routing`(갈래 꼬리표 · 판정), `components/token-composition/model`(비교 · 행렬). 계획: `tests/plans/token-composition-20261126.md`.
* `src/server/collect/collect.test.ts`: 폴더 경로 검증, MRL 축소, 식별자 검증.
* `src/server/collect/codebase/codebase.test.ts`: URL · SSRF 대역 · DNS 재바인딩 · ref · 하위 경로 검증, 클론 인자(토큰이 argv 에 없음 · 환경 격리 · 가림), 스캔(심볼릭 링크 · 비밀 파일 · 상한), 구조 인덱스(심볼 · import · 호출), 검색(호출 이웃 보강), 볼륨 폴더 소스 경로 탈출 거부.
* 코드베이스 실측(자동 테스트 아님): `collectCodebase` 를 공개 레포(expressjs/cors, pallets/flask `src/flask`)로 실제 클론 · 인덱싱 · 질의해 본 기록은 `test/20261115/codebase-researcher_report.md`.
* `src/server/collect/crawler/crawler.test.ts`: SSRF(IPv4/IPv6 차단 대역, 내부 호스트 이름, 스킴·포트·사용자 정보, 이름이 내부 주소로 풀림), robots.txt(그룹 선택, 최장 규칙, 와일드카드, Crawl-delay), 설정 상한과 지문, 링크 정규화, 청크, 랭킹, 갱신 판단, 크롤(깊이·페이지 수·중복·도메인·간격·시간 상한·robots 오류·내부 주소 리다이렉트), 크롤러 응답 변환.
* CPU 격리(수집기 영역):
  * `collect/crawler/robots/robots.test.ts`: 옛 정규식과 6만 무작위 (패턴, 경로) 비교, 고정 사례, ReDoS 시간 단언(`/*a*a*a*a*a*a*a*b` + `a` 2000자), 경로 · 패턴 · 규칙 상한.
  * `collect/codebase/symbols/imports.test.ts`: 언어별 무작위 파일(1만 5천)을 옛 정규식과 비교, 여러 줄 형식(`require(`⏎`"x"`⏎`)`, 다중 줄 import, 줄 끝 `from`, Go 블록), 4000자 줄 상한, 빈 줄 · 열린 줄 폭주 입력의 시간 단언.
  * `collect/crawler/chunk/title.test.ts`: 제목 파서를 옛 정규식과 8만 무작위 줄 비교(경계 포함), 길이 상한.
  * `workers/regex/regex.test.ts` · `workers/search/search.test.ts` · `workers/build/build.test.ts`: 실제 스레드로 판정 · 검색 · 빌드, 시한 초과 후 스레드 재생성과 복구, 대기 중 · 실행 중 취소(종료 확인 뒤 거절), 협력 취소 플래그, 스레드 크래시 · OOM(`resourceLimits`) 복구, 플래그를 못 보는 스레드의 유예 후 종료, foreground/background 우선순위와 승격, 닫기. 풀 시험용 가짜 스레드는 `workers/testing/`.
  * `workers/dist-check/dist.test.ts`: `build:server` 의 esbuild 옵션 그대로 번들해 워커 셋이 `dist/server/workers/*.js` 로 나오는지 확인하고, 그 번들만 복사한 폴더(소스 트리 · node_modules · package.json 밖)에서 정규식 · 빌드 · 검색 스레드를 실제로 띄워 한 바퀴 돈다.
  * `collect/codebase/acquire/acquire.test.ts`: 요청 취소가 공유 빌드를 죽이지 않음, 같은 키 동시 질의의 단일 빌드, foreground/background 분류, 실패 60초 백오프, git 소스(클론은 메인 · 작업 폴더 작업 id 분리 · 부모 정리), 종료 신호의 클론 중단.
  * `collect/crawler/shared.test.ts`: SQL 텍스트 · 파라미터 조립, 임베딩 고정 · 벡터 검증, 백필 단일 비행과 텍스트 일치 UPDATE, 워크의 취소 전파와 링크 판정 묶음, 크롤 백오프와 요청 취소 분리. `collect/folder/folder.test.ts`: 실행 단위 바이트 예산 · 시한 연결 · 취소(posix 경로 규칙이라 윈도우에서는 건너뛰고 리눅스 컨테이너에서 돈다).
  * `collect/crawler/store/sql.db.test.ts`: **실제 pgvector** 필요(`DUALCONTEXT_TEST_DATABASE_URL`, 없으면 건너뜀). SQL 코사인 순위 = JS 기준 구현(순서 · 점수 1e-5), 동점 정렬 · perPage, 제외 행(차원 · NaN · 키 · NULL), 영벡터 → 0, 시한이 연결 밖으로 새지 않음, `unnest` 삽입과 텍스트 일치 백필. 임시 스키마만 만들고 지운다. `docker run -d --rm -e POSTGRES_PASSWORD=x -p 127.0.0.1:<빈 포트>:5432 pgvector/pgvector:pg17` 로 띄운 DB 로 돌린다(`textsearch_ko` 는 필요 없다).
* 데이터셋 코어(빌드 · 저장 · 검색 · 이전): `datasets/search/select.test.ts`(행 id 중복 제거 · perDoc · minScore · 식별자 추가 상한 · ef_search · 식별자 임계, DB 없음)와 **실제 pgvector** 가 필요한 `datasets/build/build.db.test.ts` · `datasets/search/search.db.test.ts` · `datasets/legacy/legacy.db.test.ts` · `admin/datasets/datasets.db.test.ts`(`DUALCONTEXT_TEST_DATABASE_URL`, 없으면 건너뜀). 임베딩은 모의 모델(`datasets/testing`: 글 → 결정적 벡터, `@v:` 표기로 벡터 지정, 지연 · 실패 · 취소 신호), 출처 · 청킹은 모의 포트(`createDatasetBuilder(ctx, { ports })`). 빌드: 개수 분리(문서/청크/벡터 · 복사 · 건너뜀), 차원별 테이블(`vector(N)` · `vector(M)`)과 HNSW 컬럼, 중단(종료 신호) 후 다른 빌더의 `resume` 이 cursor 다음부터 이어 가며 중복 · 재임베딩 없음, 진행 중 · 대기 중 취소, 실패, 청크 상한, 동시 빌드 1개, 다시 동기화(해시 같은 청크 벡터 복사 · 바뀐 문서만 임베딩), 활성 + 직전 테이블 보존, 기존 테이블 출처 등록과 삭제 시 보존. 검색: 청크 전체(1,200자 이상), 식별자 5,000행 임계(5,001행 표), ef_search(250문서 × 8청크에서 HNSW 계획 확인, 대조 ef 40 은 40행 이하), MRL 2단계 = 직접 계산, 스냅샷 모델로 질의. 이전: 옛 `config.table` 조사원의 `collect` 결과가 이전 전 · 후(2회) 같고 옛 규칙 직접 계산과 같으며 테이블 md5 불변(옛 경로가 `public` 을 고정하므로 이 파일만 임시 **데이터베이스**를 만든다). 나머지는 임시 스키마. `datasets/build/e2e.db.test.ts` 는 모의 포트 없이 실제 출처(임시 데이터 폴더의 업로드 MD 24개) · 실제 청킹(마크다운, 내장 Qwen3.5, 최대 64 토큰)으로 빌드를 중단 · 재개해 ready 로 만들고, 저장된 본문을 토크나이저로 다시 세어 모두 64 이하인지, 데이터셋 조사원(`collect`)이 표식 청크를 1위로 돌려주는지 본다. 검수 보강(`build.db.test.ts` 끝 5건): 사용량이 재개 실행까지 합쳐지는지, 실패 코드(`embedding` · `embedding-dimensions` · `tokenizer` · `chunk-limit` · `not-fixed-shape`), 재개 한도(돌아오지 않는 토크나이저 단계에서 버린 빌더 3개 뒤 `crash-loop`, 정상 종료 4번은 세지 않음), 활성화 직전 취소, 반복 빌드에서 활성 · 직전 테이블 보존. DB 없이 도는 것: `datasets/search/cache.test.ts`(질의 벡터 공유 · 동시 대기 · 상한 · 실패 제거, 활성 빌드 조회는 가짜 pool), `datasets/build/usage.test.ts`(사용량 합치기 · 오류 코드 분류).
* 데이터셋 출처 · 파서 · 매핑(DB 없음, 실제 파일을 임시 폴더에 써서 읽는다): `datasets/parse/<형식>/*.test.ts`(CSV · TSV · `.gz` · JSONL · JSON 스캐너 · TXT · MD · Parquet(hyparquet-writer) · PDF(직접 짠 1.4 파일) · DOCX(저장 방식 zip), 형식 오류 = `ParseError` · 입출력 오류는 그대로), `parse/streaming.test.ts`(24MB 넘는 파일에서 첫 레코드 전 읽은 양 < 4MB, Parquet 은 첫 행 그룹만), `datasets/mapping`(템플릿 · 추정 · docId), `sources/upload`(이름 정리 · 상한 413 · 디스크 507 · 청소), `sources/folder`(glob, 경로 이탈 · `pgdata` · 정션 순환 · 볼륨 밖 링크. **파일** 심볼릭 링크 시험은 윈도우에서 건너뛰며 리눅스에서 돈다), `sources/read`(8개 형식 순서 · 모든 문서 위치에서 재개 = 나머지 · revision 변경 감지 · 모의 HF 행 상한 재개), `admin/dataset-sources`(supertest: 원시 업로드 · 413/415/507 · 폴더 · 미리보기). **실제 pgvector**(`DUALCONTEXT_TEST_DATABASE_URL`, 일회용 DB 전용 — public 에 `ds_*` 시험 테이블을 만든다): `sources/table/table.db.test.ts`(고정 형태 · 차원 · 빌드 테이블 제외 · 미리보기), `sources/upload/upload.db.test.ts`(012 스키마의 업로드 참조). 리눅스 확인은 이 파일들을 `build:server` 와 같은 esbuild 옵션으로 묶어 `node:26-alpine` 에서 `node --test` 로 돌린다(토크나이저 자산 `qwen35.merges.gz` 를 번들 옆 `tokenizer/` 에 둔다).
* 허깅페이스(실제 허깅페이스는 부르지 않는다. 모의 Hub · datasets-server · CDN 을 서로 다른 포트 = 다른 origin 으로 띄우는 `huggingface/testing`): `server/huggingface/client.test.ts`(토큰은 Hub · datasets-server 에만 붙고 CDN 리다이렉트 · 호출자가 넣은 Authorization 에는 없음, 같은 origin 상대 리다이렉트는 유지, Range 가 리다이렉트를 넘음, 리다이렉트 상한, 429 Retry-After · 5xx 지수 백오프 · 연결 거부 재시도, 없음/비공개/gated(none · pending · granted) 구분, 변환본 sha 고정과 같은 revision 재요청, 원본 파일 폴백(tree 페이지 넘김 · 분할 이름), Range 무시 서버, 토큰 비노출 — 결과 · 오류 · 스택 · 콘솔에 토큰 없음, 서버가 토큰을 되울려도 가림), `server/huggingface/parts.test.ts`(origin 판정 · Retry-After · 오류 분류 · 가림 · glob · 파일 고르기 · 파싱), `server/admin/huggingface/huggingface.test.ts`(저장 · 확인 · 삭제, 형식 오류 · 깨진 JSON 에 토큰이나 그 앞부분이 응답 · 로그에 없음, 탐색 오류 코드), `server/huggingface/token/token.db.test.ts`(**실제 PostgreSQL**, 임시 스키마 `hf_token_test_<pid>`). 화면 문구 선택은 `front/features/settings/huggingface/messages.test.ts`.
* `src/server/admin/runs/list/list.test.ts` · `src/server/admin/runs/router.test.ts`: 목록 파라미터 검증, 쿼리 빌더(필터 OR · 종류 사이 AND · 검색어 AND, 쪽 offset, 사용자 값은 전부 `$n` 파라미터), `listRuns`(total · page · match, 임베딩 실패는 `EmbeddingUnavailable`), 임베딩 저장 · 백필 상한, 라우터(400 · 503 · `/runs/filters` 순서). 가짜 pool · 가짜 모델.
* `src/server/admin/researchers/default-procedure/index.test.ts`: 기본 프로시저 검증(연결되지 않은 id 는 `400`, 연결 해제와의 모순 `400`, 저장 · 응답에 `defaultProcedureId`). 폴백 동작은 도메인 `augment/index.test.ts`(발동 · 라우팅이 골랐을 때 · 기본 없음 · 비활성/미연결 · 자료 없음 `skipped`).
* 라우팅 작성 지원(점검 · 질의 · 정적 검사 · 분석 기록, R4): DB 없음 — `authoring/check/evaluate/index.test.ts`(R1 인수 기준: 점검 중 쓰기 문장 0 · 바뀐 초안만 메모리 계산, 같은 설정의 실제 `selectResearchers` 와 선택 · 점수 · 다른 선택이 일치하고 통과 · 세 탈락 이유가 모두 나옴, 빼앗기 전/후, 첫 단계가 LLM 인 라우터는 판정 불가(`undecided`)로 분모에서 빠짐, 질의 분해가 실제 `selectForQuery` 와 선택 · 다른 선택 · 하위 질문 판정까지 같고 합집합이 결과를 바꾼 경우가 있음, LLM 분해는 임베딩만의 점검에서 채팅 없이 `partsSkipped`), `check/evaluate/verdict.test.ts`(무작위 2000건에서 통과 집합 = `selectByEmbedding`), `check/runner/index.test.ts`(LLM 반복 · 갈림 · 과반, 수집 깔때기, 스냅샷, 예상 호출 수, 오래됨 · rerun, 취소 · 동시 2개, 토큰 장부 `usage`, 대기 상한 20 초과 시 `CheckQueueFull`(행 안 만듦), 재시작 뒤 남은 queued · running 정리), `draft/schema.test.ts`(이름이 빈 새 초안이 점검 · 작성 지원 7개 요청 스키마를 모두 통과), `suggest/index.test.ts` 의 개별 라우터 우선, `check/metrics`, `queries/import/route-eval.test.ts`(실제 `test/20261115/route-eval-set.json`), `queries/candidates`, `lint/rules`, `routing/r4.test.ts`(옵션을 끄거나 생략하면 선택 · 점수 · LLM 프롬프트 · 임베딩 호출이 프로필 없는 경우와 같음). **실제 PostgreSQL**(pgvector + textsearch_ko, `DUALCONTEXT_TEST_DATABASE_URL`, 없으면 건너뜀): `authoring/db.test.ts`(질의 CRUD · 가져오기 · 분석 기록 · 점검 기록 보존 · 로그 후보 · 라벨 복사), `admin/authoring/db.test.ts`(HTTP: 임베딩 점검 · 미리보기 초안 전후로 조사원 행의 글 · `embedding` · `embedding_key` 가 같음, 점검 작업 · 가져오기(route-eval-set 형식) · 로그 라벨 · 분석 기록 · 정적 검사, 준비 안 된 데이터셋 조사원이 정적 검사 이웃 · 이웃 대조에서 빠지고 같은 조사원이 folder 면 잡힘). 두 파일은 advisory lock(20261127)으로 차례로 돈다. `docker run -d --rm -e POSTGRES_PASSWORD=x -p 127.0.0.1:<빈 포트>:5432 ai4-lab/pgvector-ko:pg17` 로 띄운 DB 로 돌렸다.
* 인수 검증(2026-11-27) 결함 회귀: `datasets/legacy/legacy.db.test.ts`(행 0개 기존 테이블 = empty · 후보 제외, 직접 적재 뒤 재시작 없이 ready, 옛 `config.table` 조사원은 그대로 후보), `datasets/search/search.db.test.ts` · `select.test.ts`(번호 참조는 매핑 원본 ID · 기존 테이블 `idColumn: true` 일 때만, CVE 같은 글자 식별자는 그대로), `front/features/datasets/model`(행 0개 빌드 = empty), `authoring/check/evaluate/baseline.test.ts` · `check/runner/index.test.ts`(다른 조사원 선택 과반, 기준 같은 반복 수, 초안 = 저장 상태면 기준 재사용 · stolen 없음 · 예상 채팅 기준 몫 0), `authoring/suggest/index.test.ts` · `suggest/improve/conflict.test.ts`(개선 프롬프트에 서버가 읽은 표본 블록, 확인용 질의 격리 유지, 데이터 주제 제외 → `dataConflict`), `front/.../routing/improve/model.test.ts`(전 · 후 0 → 개선 없음), `datasets/parse/docx/docx.test.ts`(core.xml 제목 → 첫 Heading1 → null).
* `src/server/admin/runs/list/db.test.ts`: **실제 PostgreSQL**(pgvector + textsearch_ko) 필요. `DUALCONTEXT_TEST_DATABASE_URL` 이 있을 때만 돌고 없으면 7건이 건너뛰어진다. 임시 스키마(`dc_runs_test_<pid>`)에 `initdb/*.sql` 을 적용하고 끝나면 지우므로 가리킨 DB 의 기존 테이블은 건드리지 않는다. 005 멱등, 이름 추출, 갱신 쿼리의 트리거 반영, 필터 OR/AND · total, 한국어/영어 FTS, 의미 검색 순위 · 최소 유사도 · 모델/차원 불일치 제외. 이미지에 DB 가 있으므로 `docker run --entrypoint docker-entrypoint.sh -e POSTGRES_PASSWORD=x -p 127.0.0.1:55432:5432 <이미지> postgres` 로 임시 DB 를 띄워 돌린다.
* `src/front/features/runs/**`: 실행 로그 화면의 순수 로직. 목록 쿼리스트링 구성(`api/path.ts`, 가짜 `fetch` 로 `/api/admin/runs?page&pageSize&researcher…&procedure…&q&mode` 와 필터 · 삭제 · 노드 상세 `loadNode`(키 인코딩 · 404 는 null · 그 밖의 실패는 던짐) 경로 확인), 쪽 계산과 필터 변경 시 1쪽 복귀(`query`), 해시 경로 해석(목록 · 뷰 · 노드 화면, 깨진 인코딩 방어: `route`), 이름 합치기 · 초 표기(`format`), 진행 단계(`view/phase`), 컨텍스트 마크다운 판별(`view/workbench/panel/parts/context/markdown.ts`), 실행 상세 → 그래프 변환(`view/workbench/model`: classic · decompose · reevaluate · 옛 실행, 노드 · 간선 종류 · 분류 그래프 묶음과 시간 · fromPlan 으로 합쳐지는 최종 답변 · 진행 중 상태 · 이웃), 일반 DAG 층 배치(`view/workbench/layout`: 층 = 가장 긴 경로 · 순환 · 겹침 없음 · 가로/세로 · 분류 그래프 틀 · 큰 입력). 화면 렌더 자체의 자동 시험은 없다(배포 후 브라우저 검증 몫).
* `src/front/features/datasets/**`: 데이터셋 화면의 순수 로직. 편집 초안(`model`: 기본값 복사 · 출처 탭별 입력 보존 · 출처 정체가 바뀌면 매핑 재추정 · 표 형태 미리보기의 자동 추정 채택(같은 초안이면 같은 객체) · 기존 테이블 차원 채움 · 저장 전 문제(이름 · 출처 · 매핑 본문 · 청킹 · 임베딩 · MRL 2,000 한도) · dirty 판정 · 빌드 반영 준비 상태), MRL 선택지 · 모델 바꿈(`embedding/model`), 토큰 분포 구간(`chunking/model`), 진행률 · 폴링 · 취소 · 다시 동기화 대상(`build/model`), `{열}` 템플릿(`mapping/model`), HF 저장소 이름 · 하위 집합/분할 기본 선택 · 접근 차단(`source/huggingface/model`), 폴더 경로 · glob(`source/folder/model`), 업로드 형식 · 크기 검사 · 결과 반영(`source/upload/model`), 검색 옵션 ↔ config(`search-options/model`: minScore 0 보존 · 빈 값/자동은 키 생략 · 서버 스키마와 같은 범위), 오류 코드(`errors/model`: **서버 소스를 읽어** `SourceErrorCode` · 실제로 던지는 `new SourceError` 코드 · `HfErrorCode` · 허깅페이스 라우터의 `error` 코드 · 서버가 내는 미리보기 경고 code 가 화면 표에 모두 있는지 대조, 본문 code → error → 상태 순). 조사원 폼 모델(`researchers/form/model`)은 데이터셋 검색 옵션 왕복과, 옛 테이블 → 데이터셋 전환 때 옛 minScore · snippetChars 가 섞이지 않음을 확인한다. 화면 렌더는 배포 후 브라우저 검증 몫.
* `src/front/features/plan/api/api.test.ts`: 저장 실패에서 서버 검증 문장 추출(400 + `{error}` 만, 그 밖은 null), 옛 설정에 없는 `maxProvidedChars` 를 기본값으로 채우기(`withPlanDefaults`).
* `src/server/plan/parse/index.test.ts`: 응답 JSON 추출(코드펜스 · 잡설 · 문자열 속 괄호, 기대 스키마에 맞는 후보 선택), 항목 검증 · 이름 중복 · 길이 상한, 중복 정리 번호 · 기존 id 검증, 점수 클램프, 평가 형식 오류(missing 없음 · 배열 아님 · 항목 틀림)는 던짐.
* `src/server/plan/config/index.test.ts`: 기본 설정(classic), 계약 범위, 옛 행 채우기, 실행 한 번 override(숫자 한도만, 저장 설정 불변), 옛 기본 프롬프트 승격(고친 키는 유지).
* 빈틈 조사: 도메인 `plan/assess/index.test.ts`(인용 대조 · 틀 제외 · 상한, on/shadow/off 경로, 실패 되돌림, 취소, 재평가 강제 조사, `augmentQuery` search 분리), `src/server/plan/{parse,ports,config}` 시험(점검 응답의 엄격한 해석, 검색 문장 덧붙임, 노드 시도 필드 초기화, 옛 설정 채우기). 계획: `tests/plans/gap-research-20261125.md`.
* `src/server/plan/provided/index.test.ts`: 사전 컨텍스트 중첩 제거(실제 `writeContext` 3단계 사슬에서 아래 단계 자료가 다시 실리지 않음, 섹션 경계 · 여러 섹션 · 머리글 없는 글), 길이 상한과 「(이하 N자 생략)」의 N.
* `src/server/plan/ports/index.test.ts`: build 가 다듬은 사전 컨텍스트(중첩 제거 · 자르기)를 넘김. 가짜 모델로 포트 어댑터(프롬프트 자리표시자, 상한, 실패는 던짐, build 의 아이템 질의 · provided 전달 · 원본 기록, answer 프롬프트, 평가 부족 항목을 자르지 않음, 구분자 무력화 · 주입 문자열이 데이터 구간을 닫지 못함, 기본 프롬프트의 구분자 · 안내 · 편향 문구 없음).
* `src/server/augment/index.test.ts`: `runAugment` 모드 분기(classic 은 기존 결과 그대로 · plan null, mode override, 실제 도메인 플래너 + 가짜 모델의 decompose, analyze 실패는 던짐, reevaluate 답변 재사용 조건), `planResult` 평탄화.
* `src/server/admin/plan/index.test.ts`: `GET/PUT /plan/config`(400 시 저장 안 함), `GET /plan/defaults` 모양, `POST /augment` 의 `mode` · `plan` 검증 400.
* `src/server/admin/runs/lifecycle/index.test.ts`: 가짜 pool 로 시험 실행(부분 trace 저장 · 최종이 부분을 덮지 않는 순서 · `createTraceSaver` 의 대기 중 push 병합과 쓰기 실패 무시, 스냅샷 `settings.plan`, `plan` 열 저장, `plan_progress` 기록, override 가 저장 설정을 바꾸지 않음, 재사용한 증강 후 답변, 플래너 실패는 error). 노드 기록(classic · 계획 실행의 `onNode` 조각이 `augment_run_nodes` 에 쓰이고 최종 답변이 `answer:before` · `after` 노드가 되며 노드 쓰기가 실행 종료 기록보다 먼저 끝나는 순서, 계획의 답 재사용 시 `answer:after` 가 없는 것)도 본다.
* `src/server/plan/calls/index.test.ts`: `recordModel`(순서 · 위임 · 실패 기록 · 6만 자 자르기와 원래 응답 보존 · 노드별 래퍼의 병렬 분리). `src/server/admin/runs/nodes/index.test.ts`: `createNodeSaver`(필드별 합침 · 대기 중 같은 키 병합 · 실패 무시), 키 검사, `GET /runs/:id/nodes/:key`(인코딩 · 404 · 400). `src/server/plan/ports/index.test.ts` 의 `onNode`: 포트별 키 규칙 · 실패 호출 기록 · build 의 호출 분리 · 사전 컨텍스트 길이. 마이그레이션 `008_run_nodes.sql` 은 일회용 DB 에 두 번 적용해 멱등 · 병합 upsert · cascade 삭제를 직접 확인했다(자동 테스트는 아님).
* `src/server/writer/index.test.ts`: 사전 컨텍스트가 없으면 프롬프트가 이전과 같고, 있으면 `{{provided}}` / 첫 `{{query}}` 뒤 / 끝에 들어가며 LLM 실패 대체 조립에도 남는다.
* `packages/dualcontext_domain/src/server/augment/index.test.ts`: 라우팅, 폴백, 프로시저 상위 개수, 쌍별 라이터 호출 수, 수집 실패 표시, 사전 컨텍스트(라이터에만 전달 · 빈 배열이면 기존 호출과 같음).
* `packages/dualcontext_domain/src/server/route/index.test.ts`: 코사인 상위 K, LLM 답 파싱.

* `src/server/mcp/tools/augment/index.test.ts`: MCP 도구 호출이 `source=mcp` 로 기록되고 최종 답변 모델 호출이 없음, 빈 컨텍스트, 실패는 오류 + `error` 행. `workbench/model/model.test.ts` 의 MCP 케이스: 최종 답변 노드를 그리지 않음.
* MCP 실행 로그 실측 계획 · 보고서: `tests/plans/mcp-run-log-20261118.md`, `tests/reports/mcp-run-log/20261118_165528.md`(스크립트 `test/20261118/`).

* 보안 회귀(2026-11-27 독립 검수 재현): `datasets/sources/table/guard.test.ts` · `authoring/profile/index.test.ts`(서비스 테이블 · 고정 형태 밖 컬럼 거부, 토큰이 응답 · 프롬프트에 없음, 정상 프리셋 설정 통과) · `db/service-tables.test.ts`(목록 = initdb 대조), `datasets/parse/{docx/zip,pdf/scan,parquet/compressors,stream/stream}.test.ts`(압축 폭탄 · gzip 비율 · 긴 줄 선형 시간), `huggingface/http/body.test.ts`(응답 크기 · 점 경로 조각), `datasets/sources/upload/reservations.test.ts`(동시 업로드 429 · 예약 포함 507), `collect/folder/folder.test.ts` · `collect/collect.test.ts` · `datasets/sources/folder/folder.test.ts`(링크 · 정션 실제 경로 · 숨김 경로), `http-guard/guard.test.ts`(Host 허용 목록 · 교차 출처 단순 요청 · 본문 없는 POST · 원시 업로드 PUT · 내부 listener). 폴더 조사원 시험은 이제 윈도우 호스트에서도 돈다(경로 규칙이 호스트 path).

## 타입 검사

```sh
npm run lint --workspaces
```

## 배포된 서비스

프로젝트별 관리자 화면의 `project-identity`는 이름과 ID를 함께 표시한다. 두 배포본의 데이터·실행·MCP 분리는 [프로젝트 인수 시험](../tests/plans/projects-20261129.md)에서 확인한다.

```sh
npm run deploy dualcontext
```

배포가 게시 포트와 `GET /health` 를 확인하고 리포트 블록을 낸다. 배포된 컨테이너가 테스트 대상이다.

## MCP stdio

배포 뒤 `docker exec -i` 로 `tools/list`, `tools/call` 을 실제로 보낸다. 도구가 `augment_context` 하나뿐인지 확인한다.
Git Bash 에서는 `MSYS_NO_PATHCONV=1` 을 붙여야 `/app/...` 경로가 변환되지 않는다.

## 답변 점검(질의 → 증강 컨텍스트)

사전 정의 데이터를 적재한 뒤 `POST /api/admin/augment` 로 분야별 질의를 보내, 올바른 조사원 · 프로시저가 선택되고
근거가 출처와 함께 나오는지 본다. 결과와 판정은 `test/` 의 날짜 폴더 리포트에 남긴다.

## 라우팅 판정 점검(조사원이 없다는 판정)

`test/20261113/` 의 스크립트 3개: `routing-calibration.mjs`(질의와 조사원 설명의 유사도 분포로 기준값 선정), `routing-heldout.mjs`(기준값을 정할 때 쓰지 않은 질의 24개를 MCP 로 확인, 라벨은 실행 전에 고정), `routing-llm-eval.mjs`(같은 질의를 LLM 라우팅으로).

## 내장 크롤러 · 단일 컨테이너

```sh
npm run crawler:check
```

운영 스택을 건드리지 않는 일회용 컨테이너에서 이미지 빌드, 헬스, 프로세스 계정, 크롤러의 DB · 볼륨 · sudo 접근 거부, 한국어 검색, 실제 크롤(서버의 클라이언트 코드), 토큰 · SSRF 거부, 크롤러 강제 종료 후 재시작, 정지를 확인한다. 항목의 뜻은 [crawler.md](crawler.md). 크롤 확인은 `https://example.com` 접속이 필요하다. 크롤 → 청크 → 임베딩 → 검색 전체 경로는 배포 환경(AI 서버 설정)에서 확인한다.

## 브라우저

`headless-browser-test` 스킬로 배포된 URL 에서 왼쪽 메뉴 이동, 조사원 저장, 시험 실행을 검증한다. 로케이터는 `constraints.md` 의 것만 쓴다.

## 실행 모델(큐 · 취소 · 중계) 검증

계획과 기대 결과는 `tests/plans/execution-model-20261119.md`, 실행 기록은 `tests/reports/execution-model/` 에 있다. 단위 시험: `queue/`(상태기계 · 순환 · 지연 · aging · 취소 경쟁), `model/`(게이트웨이 · 재시도 · 스트림 가드: 로컬 HTTP 서버로 병렬성과 취소를 검증), `run/`, `admin/runs/lifecycle/`(종료 순서 · 보관 삭제 · 허브), `internal/` · `mcp/transport/`(중계 · 연결 이탈 판정 · SDK 연결에서 요청 ID 0 취소와 진행 알림). 배포 후 실서버 스크립트(`test/20261119/`): `mcp-verify.mjs`(중계 · 취소 · EOF), `codebase-worker-check.mjs`(스레드 소비자), `parallelism-bench.mjs`(옛 방식 대비 병렬성), `plan-run.mjs` · `mcp-effort.mjs`(실호출 중 큐 표본), `sse-live-check.mjs`(헤드리스 브라우저 SSE).

## 조사원 수집 큐 · 질의분해 관측

계획과 기대 결과는 `tests/plans/collect-queues-20261119.md`, 실행 기록은 `tests/reports/collect-queues/` 에 있다. 단위 시험: `collect/queues/index.test.ts`(동시 처리 수 상한 · 종류 간 격리 · 취소 · `collect` 연결 · 종료). 관측: `test/20261119/host-monitor.ps1`(호스트 · 컨테이너 · 큐 지표를 2초 간격으로 디스크에 남기고 임계치를 넘으면 실행을 자동 취소) + `test/20261119/decompose-run.mjs`(저장된 한도 그대로 질의분해). 큐 효과의 전후 비교와 코드베이스 · 크롤러 조사원이 고르는 질의의 부하는 아직 측정하지 않았다(보고서 「Failures」).

## 토큰 계측

`server/tokens/ledger/index.test.ts`: 가짜 추론 서버로 서버 `usage` · 어림 · 재시도 · `stream_options` 거절 · 실행 간 장부 분리 · 큐의 문맥을 확인한다. 토크나이저의 외부 기준 시험은 `packages/tokenizer`.

## 출처 번호

계획 `tests/plans/source-labels-20261126.md`, 보고 `tests/reports/source-labels/`. 단위 시험: 도메인 `write`, 앱 `augment` · `writer`. 실행 로그의 번호 검사: `test/20261126/labels/run.mjs <서버> <실행 번호…>`(템플릿 라이터의 글이 대상).

## LLM 라이터의 자료 중복

계획 `tests/plans/writer-material-dup-20261126.md`, 보고 `tests/reports/writer-material-dup/`. 단위 시험: `server/writer/index.test.ts`. 격리 인스턴스 검사: `test/20261126/writer-dup/run.mjs <서버> <표지>`(가짜 서버가 받은 라이터 프롬프트가 기준).

## 라이터 실패 표지 보존

계획 `tests/plans/writer-fail-notice-20261126.md`, 보고 `tests/reports/writer-fail-notice/`. 단위 시험: 도메인 `fit`. 격리 인스턴스 검사: `test/20261126/writer-fail/run.mjs <서버> <표지>`(가짜 서버가 라이터 요청을 거절한다).

## 크기 인자의 질의 분해 배분

계획 `tests/plans/size-split-20261126.md`, 보고 `tests/reports/size-split/`. 단위 시험: 도메인 `budget`, 앱 `mcp/tools/augment/envelope`. 격리 인스턴스 검사: `test/20261126/size-split/run.mjs <서버> <표지>`.

## 노드 예산 명세

계획 `tests/plans/node-budget-20261126.md`, 보고 `tests/reports/node-budget/`. 단위 시험: 도메인 `budget` · `plan`, 앱 `writer`. 격리 인스턴스 검사: `test/20261126/node-budget/run.mjs <서버> <표지>`.

## 조사원별 몫

계획 · 보고는 노드 예산 명세와 같은 문서다. 격리 인스턴스 검사: `test/20261126/researcher-share/run.mjs <서버> <표지>`.

## 최종 축약의 표기 손실

계획 `tests/plans/final-fit-loss-20261126.md`, 보고 `tests/reports/final-fit-loss/`. 저장된 실행의 판정 재현과 손실 측정: `test/20261126/fitloss/run.mjs <실행 번호>`.
