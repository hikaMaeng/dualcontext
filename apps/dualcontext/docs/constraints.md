# 제약

## 파급 범위

| 표면 | 소비자 | 깨면 안 되는 불변식 |
| --- | --- | --- |
| MCP 도구 `augment_context` | 외부 MCP 클라이언트 | 도구는 하나, 인자는 `query` 와 선택 `effort` · `size` 셋. `size`(small · medium · large)는 토큰 수가 아니라 추상 등급이고 내부 정의는 서버가 가진다(없으면 줄이지 않는다). 리플렉션 횟수 · 한도 · 프롬프트 · 토큰 수를 받는 인자를 더하지 않는다(호출자는 단계 하나와 크기 등급 하나만 고른다). 응답은 고정 머리 + 컨텍스트이고 서버 안에서 만든 답변 · 평가 점수 · 이유는 싣지 않는다. 설명문 · 머리 형식을 바꾸면 모든 호스트 모델의 호출 행태가 바뀐다. |
| 컨텍스트 예산 (`server/budget`, `server/fit`, 도메인 `server/budget` · `server/fit`) | 모델 호출 · 실행 로그 · MCP 응답 | 노드 출력 · 라이터 자료 · 최종 컨텍스트는 **상한을 만들기 전에 정하고 넘으면 맞춘다**(`fitOutput`). 새 모델 호출 경로는 창을 넘지 않게 `ModelClient` 를 지난다(호출 전 검사). 컨텍스트 창이 0 이면 예산을 쓰지 않는다. 축약 결과를 믿지 않는다: 상한 · 질의 표기 · 새 수치를 코드로 대조한다([context-budget](context-budget.md)). |
| 토큰 계측 (`server/model`, `server/tokens`) | 실행 로그 · MCP 응답 머리 · 관리자 화면 | 모델 요청은 `model/` 을 지나야 장부에 남는다(직접 `fetch` 하지 않는다). 새 호출 경로에는 `withUsage` 로 `stage` 를 붙인다. 작업 큐는 접수한 쪽의 비동기 문맥에서 일을 돌려야 한다. 어림값은 비용 청구의 근거가 아니다([token-usage](token-usage.md)). |
| `GET /health` | 배포 검증, 컨테이너 `HEALTHCHECK`, 브라우저 스모크 | 인증 없음. DB 가 안 되면 `503`. 경로를 바꾸면 배포 리포트와 이미지 헬스가 같이 깨진다. |
| `readEnv` | 프로세스 시작 | 범위 밖 값은 기본값으로 덮지 않고 던진다. |
| stdio 모드 stdout | MCP 클라이언트 | stdout 은 프로토콜 전용. 로그는 stderr. |
| `ds_*` 테이블 벡터 | pgvector 조사원 | `embedding`(768) 은 설정된 임베딩 모델의 출력이고, `embedding_mrl`(256) 은 그 앞 256개를 재정규화한 값이다. 모델이나 차원을 바꾸면 전부 다시 임베딩해야 한다. |
| `augment_runs` 로그 | 관리자 「실행 로그」 화면 | 시험 실행과 **MCP 호출 모두** 기록한다(열 `source`: `test` · `mcp`, 옛 행은 `test`. MCP 호출은 같은 목록에 `MCP` 뱃지로 나오고 최종 답변(증강 전 · 후)은 만들지 않는다). 키 `id`, 범위 전체, 상한 최근 500건(MCP 호출도 같은 상한을 나눠 쓰고, 새 로그를 쓸 때 오래된 것을 지운다), 지우는 쪽 서버 · 관리자(개별 삭제). `settings` 스냅샷에는 API 키를 넣지 않는다. 질의 원문과 수집된 자료가 평문으로 남는다. |
| `runAugment` · `plan_config` (`augment/index.ts`, `plan/config`) | MCP 도구, 시험 실행(`admin/runs/lifecycle`), 관리자 「계획 설정」 화면 | 저장 기본 `classic` = 기존 경로와 같은 결과(`plan: null`). 계획 모드 결과도 `AugmentResult` 모양(`researcherRouting: "plan"`, 평탄화한 `pairs[].item`). 실행 상세의 `plan`(`PlanTrace`) · `planProgress` · `settings.plan` 은 프런트가 읽는 계약이다. |
| 조사원 임베딩 캐시 | 라우터(임베딩) | `embedding_key` = 모델 이름 + 글의 해시. 글이나 모델이 바뀌면 키가 달라져 다시 계산한다. |
| 코드베이스 인덱스 `codebase/<키>/index.json` | 코드베이스 조사원 | 볼륨 하위 폴더(단일 볼륨 규칙 유지). 키 = 출처 설정(url · ref · subPath, 또는 폴더 경로)의 해시 16자, 범위 = 조사원 설정 하나(같은 설정은 공유), 상한 파일당 64MB, 오래되면 질의가 뒤에서 갱신한다. **조사원을 지우거나 설정을 바꿔도 옛 키 폴더는 자동으로 지워지지 않는다**(수동 삭제). 형식 `version` 이 다르면 다시 만든다. |

## 컨테이너

* 크롤러(Crawl4AI)도 **이 컨테이너 안에서** 돈다. 버전 고정 위치, 계정 분리, 올리는 절차는 [crawler.md](crawler.md).

* **컨테이너 하나, 볼륨 하나.** 둘을 늘리지 않는다. 영속 대상은 볼륨 하위 폴더로 나눈다. 볼륨 마운트 경로 `/var/lib/postgresql/data` 를 바꾸면 기존 볼륨이 이어지지 않는다.
* PostgreSQL 은 TCP 로 듣지 않고 `postgres` 만 열 수 있는 unix 소켓(`/var/run/postgresql`, `0700`)에서만 듣는다. `trust` 인증은 이 전제에서만 안전하다(같은 컨테이너의 크롤러 계정이 loopback 을 공유한다). 컨테이너 안 접속은 `docker exec dualcontext psql -U postgres -d dualcontext`.
* 관리자 사이트에 인증이 없으므로 compose 는 호스트 포트를 `127.0.0.1` 로만 연다. 외부에 열려면 인증을 먼저 추가한다.
* 볼륨의 `pgdata` 는 PostgreSQL 17 메이저에 묶인다.
* 이미지에 `git` 이 남는다(코드베이스 조사원이 런타임에 얕은 클론을 한다). 새 컨테이너 · 볼륨은 만들지 않았고 클론 작업 폴더와 인덱스는 볼륨의 `codebase/` 아래다.
* Dockerfile 은 프로젝트를 빌드하지 않는다. 컴파일하는 것은 이미지 소유 도구(mecab-ko, textsearch_ko)뿐이고 별도 빌드 단계에서 한다. 두 도구는 고정되지 않은 위치(bitbucket, GitHub 기본 브랜치)에서 받는다. PostgreSQL · pgvector 의 마이너 버전은 빌드 시점 PGDG 저장소의 것이다.

## 보안

* **API 키는 쓰기 전용**이다. 조회 API 는 `hasApiKey` 만 돌려준다. 다만 DB(볼륨)에 평문으로 저장된다. 볼륨 접근 권한이 곧 키 접근 권한이다.
* 관리자가 입력하는 테이블 · 컬럼 이름은 SQL 에 직접 들어가므로 식별자 형태(`^[a-z_][a-z0-9_]*$`)만 허용하고 큰따옴표로 감싼다. 값은 모두 바인딩한다.
* **서비스 자체 테이블은 어떤 설정으로도 읽히지 않는다.** 옛 테이블 조사원(`pgvector` + `config.table`)의 수집 · 점검의 수집 단계 · 프로필 표본 · 저장 스키마, 기존 테이블 데이터셋 출처(목록 · 등록 · 미리보기)가 같은 관문을 지난다(`datasets/sources/table/guard.ts`, 목록 `db/service-tables.ts`): `hf_settings` · `ai_server` 등 initdb 가 만드는 서비스 테이블과 빌드 테이블(`ds_u*_b*`) 거부, 컬럼은 고정 형태의 것만(글 · 제목 `title|body|source_id`, 번호 `id|source_id`, 벡터 `embedding`, 축소 `embedding_mrl`), 읽기 직전 DB 카탈로그로 고정 형태(`id, source_id, title, body, embedding vector(N)`)를 확인한다(통과 결과는 풀마다 60초 · 256개 캐시). 거부는 작성 지원 API 400 `code: "table-not-allowed"`, 조사원 저장 400, 수집은 그 조사원의 실패. initdb 에 테이블을 더하면 목록에도 더한다(시험 `service-tables.test.ts` 가 대조한다).
* 폴더 조사원 · 프로필 폴더 표본 · 데이터셋 폴더 출처는 같은 경로 관문(`datasets/sources/folder/guard.ts`)을 쓴다: 볼륨 밖 경로 · 절대 경로 · `..` · `pgdata` 를 글자로 거부하고, 실제 경로(realpath)가 볼륨 밖이거나 `pgdata` 면(심볼릭 링크 · 정션) 거부한다. 폴더 안의 링크 항목은 따라가지 않고, 파일은 열기 직전 실제 경로를 다시 확인한다(리눅스는 `O_NOFOLLOW`).
* **숨김 경로(점으로 시작하는 이름: `.git` · `.env` · `.ssh` …)는 기본으로 읽지 않는다.** 폴더 조사원 · 프로필 표본은 늘, 데이터셋 폴더 출처의 목록 · 탐색 · 미리보기는 포함 glob 이 점 조각을 직접 적었을 때(`.github/**`)만 그 탐색에 넣는다.
* **관리 API 요청 관문**(`http-guard/`, `/api/admin` 전체 · 원시 본문 업로드 포함, 내부 listener 도 Host 만): Host 가 `127.0.0.1` · `localhost` · `[::1]` × (`PORT` · `DUALCONTEXT_HOST_PORT` · `DUALCONTEXT_PORT`) 가 아니면 421 `host-not-allowed`(DNS rebinding 차단). 다른 이름은 `DUALCONTEXT_ALLOWED_HOSTS=이름[:포트],…` 로 더한다. compose 는 게시 포트를 `DUALCONTEXT_HOST_PORT` 로 컨테이너에 넘긴다(게시 포트를 바꾸면 그 값도 같이 바뀐다). 상태를 바꾸는 메서드(GET · HEAD · OPTIONS 외)는 `Sec-Fetch-Site` 가 `same-origin` · `none` 이 아니거나 `Origin` 이 `null` · 허용 Host 밖이면 403 `cross-origin`(Content-Type · 본문 유무와 무관, 본문을 읽기 전에 판정). 브라우저가 아닌 클라이언트(적재 · 시험 스크립트, 헬스 확인, MCP 중계)는 두 헤더를 보내지 않아 Host 만 본다. `/health` · `/api/health` 와 화면 파일은 관문 밖이다.
* **압축 해제 상한(형식 오류로 그 파일만 건너뛴다).** 괄호 안 수치는 2026-11-27 재현의 수정 전 측정이다(각 모듈 머리말에 같은 근거).
  * DOCX: mammoth 앞에서 zip 중앙 디렉터리를 읽고 항목마다 실제로 풀어 센다(선언값을 믿지 않는다). 항목 1만 개, 전체 512MB, 내용이 XML 로 보이는 항목 합 8MB(72KB 파일의 XML 20MB 가 maxRSS 2,009MB 를 썼다), zip64 · 저장/deflate 외 방식 거부.
  * PDF: pdf.js 앞에서 모든 `stream` 을 FlateDecode 로 풀어 본 합 128MB(196KB 파일의 내용 64MB 가 12.0초 · 914MB). **검사가 보지 못하는 것**: 암호화된 PDF, Flate 앞에 다른 필터를 겹친 스트림(ASCII85 · ASCIIHex), LZWDecode. Flate 그림이 많은 PDF 는 상한에 걸릴 수 있다.
  * Parquet: 페이지 하나의 선언 비압축 크기 64MB, 행 구간 한 덩어리의 해제 합 512MB, ZSTD 는 선언 길이 버퍼에만 푼다(1.2MB GZIP 파일의 페이지 256MB 가 maxRSS 776MB).
  * gzip(`.gz` 순차 형식): 해제 바이트가 압축본의 100배(64MB 이상 2GB 이하, 크기를 모르면 2GB)를 넘으면 중단(1MB 파일이 55초 동안 레코드 5,368만 개를 냈다).
  * 줄 나누기(`parse/stream` 의 `splitLines`)는 줄 길이에 선형이다(줄바꿈 없는 32M 글자: 예전 4,239ms → 9ms).
* 허깅페이스 JSON 응답(API · `tokenizer.json` 등 모델 파일)은 `Content-Length` 와 실제로 읽은 바이트 둘 다 상한(API 32MB, 모델 JSON 64MB, 오류 본문 64KB)을 본다. Range 응답(206)도 요청한 길이까지만 읽는다. URL 경로에 들어가는 config · split · 파일 경로 · revision 의 `.` · `..` 조각은 거부한다(400, URL 정규화로 다른 API 경로가 되지 않게).
* 업로드는 동시 4개(`DUALCONTEXT_UPLOAD_CONCURRENCY`, 1~64)까지, 넘으면 429 `too-many-uploads`. 남은 디스크 검사는 내 예상 크기(Content-Length, 없으면 파일 상한)에 다른 진행 중 업로드가 아직 쓰지 않은 예약 바이트를 더해 본다.
* **코드베이스 조사원(클론한 코드는 데이터일 뿐 실행하지 않는다).**
  * 클론: https 만, URL 의 계정 정보 · 포트 · 쿼리 거부, 점 없는 호스트 · `localhost` · `.local` `.internal` 류 거부, 호스트를 풀어 **모든** 주소가 내부 · 루프백 · 링크로컬(169.254.169.254 메타데이터 포함) · 예약 · IPv4 매핑 · NAT64 · 6to4 대역이 아님을 확인한 뒤 그 IP 를 git 에 고정(`http.curloptResolve`)해 DNS 재바인딩을 막는다. 리다이렉트는 따르지 않는다(`http.followRedirects=false`). `GIT_ALLOW_PROTOCOL=https`.
  * git 은 셸 없이 argv 로 띄우고 `--` 뒤에 URL, 훅 · fsmonitor 끔, 서브모듈 안 받음, `core.symlinks=false`, 부모 프로세스 환경(`DUALCONTEXT_LLM_API_KEY` 포함)을 물려주지 않는다. 브랜치 · 태그 이름은 `^[A-Za-z0-9][A-Za-z0-9._/-]*$`(앞 하이픈 · `..` 거부)만 받는다.
  * 토큰: URL 에 넣을 수 없다(저장 전 거부). 비공개 레포는 서버 환경 변수 이름(`tokenEnv`)만 설정에 두고 값은 git 의 환경 설정(`GIT_CONFIG_*`)으로만 넘긴다. argv · 파일 · 인덱스 · 로그에 쓰지 않고 git 출력은 토큰과 그 base64 를 가려서 오류 메시지에 쓴다. 이번 구현은 공개 레포로만 실측했고 토큰 경로는 단위 테스트(argv 에 없음 · 가림)만 했다.
  * 파일 순회: 심볼릭 링크는 파일 · 폴더 모두 따라가지 않고, 볼륨 폴더 소스는 실제 경로(realpath)가 볼륨 안인지 확인한다. `.git` · `node_modules` · 빌드 산출물 폴더와 `.env` · 키 · 인증서 · `.npmrc` 류 파일은 읽지 않는다. 시간 · 파일 수 · 총 바이트 · 파일당 200KB · 클론 크기 상한을 넘으면 중단한다.
  * 남는 위험: 소스 조각이 그대로 컨텍스트와 LLM 에 실린다(본문에 박힌 비밀은 걸러지지 않는다). 허용 호스트 목록은 아직 없다.

## CPU 격리(스레드)와 수집기 상한

동기 CPU 작업(색인 읽기 · 파싱 · 검색, 스캔 · 심볼 · 그래프, 임의 정규식)은 이벤트 루프를 잡지 않도록 `node:worker_threads` 소비자에서 돈다. 설계 근거는 `execution-design.md`(v5).

| 항목 | 규칙 |
| --- | --- |
| `cpu.search` | 스레드 `DUALCONTEXT_SEARCH_WORKERS`(기본 2)개, 색인 파일 경로 해시로 스레드에 고정. 색인 읽기 · 파싱 · 검색기(BM25)를 스레드 안에 캐시하고 메인에는 topK 자료와 점수만 돌려준다(색인 복제 없음). 무효화 세대 = 파일 `mtimeMs:size:ino` + 파싱한 `builtAt`. 캐시 예산은 총 `DUALCONTEXT_SEARCH_CACHE_MB`(기본 512)를 스레드 수로 나눈 바이트이고 항목 크기 추정은 색인 파일 바이트 × 4(LRU, 방금 넣은 항목 하나는 예산을 넘어도 남는다). 스레드 힙 `DUALCONTEXT_SEARCH_HEAP_MB`(기본 768, `resourceLimits` 는 힙만 제한하므로 RSS 는 따로 본다). OOM · 스레드 오류는 실행 중이던 작업만 실패시키고 다음 작업에서 새 스레드로 복구한다. 색인 읽기 경로에도 64MB 상한 |
| 취소 | 검색은 협력적이다: 메인이 공유 `Int32Array` 플래그를 켜면 스레드가 구축 루프(심볼 256개마다)와 검색 루프(용어 · 후보 단위)에서 확인해 멈춘다(스레드를 죽이지 않아 캐시가 남는다). 5초 안에 응답이 없으면 스레드를 끝내고 다시 띄운다 |
| `cpu.build` | 동시 작업 `DUALCONTEXT_CPU_WORKERS`(기본 `min(2, cpus-1)`, 최소 1), 작업 하나가 스레드 하나(힙 `DUALCONTEXT_BUILD_HEAP_MB` 기본 2048). 질의 경로의 cold 빌드(foreground)가 갱신 · 예열(background)보다 먼저 슬롯을 가져간다. 취소 · 시한(`maxIndexSeconds` + 30초)은 `terminate` 후 종료 확인 뒤에 거절하고 부모가 작업 id 로 나뉜 임시 폴더 · 임시 인덱스를 지운다. git 클론은 메인에서 `spawn` 하며 부모가 신호로 죽인다 |
| `cpu.regex` | 전용 스레드 1개(종료 가능), 링크 50개 묶음이 작업 하나, 대상 2048자, 시작을 알린 뒤 200ms. 위 「크롤러 조사원」 표 참고 |
| 공유 작업 | 인덱스 빌드 · 크롤 · 임베딩 백필은 여러 요청이 기다리는 작업이라 요청의 취소 신호로 죽지 않는다(`raceAbort` 로 기다림에서만 떨어진다). 각자 시한과 종료 신호(`shutdownWorkers`)만 따른다 |
| 취소 규약 | 수집기 진입 함수는 선택 인자 `signal` 을 받아 `fetch` 에 넘기고, 폴더 · 스캔 루프는 파일 사이에서 확인하며, 취소할 수 없는 대기(DB 쿼리)는 `raceAbort` 로 분기를 즉시 끝낸다. 취소(이름이 `RunAborted` · `AbortError`)는 일반 실패로 삼키지 않고 다시 던진다(웹 검색어 재작성 폴백 · 크롤 robots/페이지 실패 흡수 포함) |
| 폴더 조사원 | 실행 단위 총 바이트 예산 기본 20MB(`DUALCONTEXT_FOLDER_RUN_MB`): 한 실행의 폴더 조사원들이 합쳐 읽는다. 남은 예산보다 큰 파일은 건너뛰고 작은 파일은 계속 읽는다. 검색 쿼리 시한 30초 |
| import 추출 | 줄 단위 스캔, 줄 길이 4000자 초과 줄의 import 는 무시(압축 번들). 여러 줄 형식은 `require(` · `import(` · `from` · 홀로 선 `import` 로 끝나는 줄 뒤 6줄까지와 Go `import ( … )` 블록만 잇는다 |

## 크롤러 조사원

| 항목 | 규칙 |
| --- | --- |
| SSRF | 크롤러에 보내기 전에 **모든 URL**(시작 URL, 링크, 리다이렉트 결과)을 `guard` 가 검사한다: http/https 만, 사용자 정보 금지, 포트 80·443·8080·8443 만, `localhost`·점 없는 이름(compose 서비스 이름)·`.local/.internal/.lan` 등 금지, 이름이 풀리는 **모든** 주소가 공인 주소여야 한다(사설·루프백·링크 로컬(169.254.169.254 클라우드 메타데이터)·CGNAT·멀티캐스트·예약, IPv6 고유 로컬·링크 로컬·IPv4 매핑·NAT64·6to4 차단). robots.txt 는 연결 시점에 주소를 다시 검사하는 전용 Agent 로 받는다(DNS rebinding 방지). 내장 크롤러(Crawl4AI)도 자체 SSRF 차단을 가진다(두 겹) |
| 남는 위험 | 크롤러가 렌더링 중 일으키는 **하위 요청**(이미지·스크립트·XHR)과 서버 측 리다이렉트는 dualcontext 가 사전에 볼 수 없다. 최종 URL 이 내부·허용 밖이면 내용을 버리고, 그 전의 요청은 Crawl4AI 의 내장 SSRF 차단에 맡긴다. 크롤러는 서버와 같은 컨테이너에 있으므로, Crawl4AI 차단을 우회하는 취약점이 있으면 `127.0.0.1:18081`(인증 없는 관리자)에 닿을 수 있다. 네트워크 분리는 하지 않았다([crawler.md](crawler.md) 「격리」) |
| robots.txt | origin 마다 한 번 받아 해석한다. 이 봇 이름(`dualcontext`)의 그룹이 있으면 그것만, 없으면 `*`. 가장 긴 규칙 우선, 같으면 Allow. `Crawl-delay` 반영. 404 등 4xx 는 전부 허용, 5xx·접속 실패는 그 origin 을 이번 크롤에서 **전부 금지**로 본다. 크롤러의 브라우저 User-Agent 도 같은 토큰을 밝힌다. 매칭은 정규식이 아니라 리터럴 조각 탐욕 배치이고 상한이 있다: 경로 2048자(넘으면 앞 2048자만 본다), 패턴 256자(넘으면 Allow 규칙은 버리고 Disallow 규칙은 앞 256자의 접두 규칙으로 줄인다), 선택된 그룹을 합친 규칙 200개(넘으면 앞쪽만 쓴다) |
| include/exclude 패턴 | 관리자가 쓴 임의 정규식이라 메인 스레드에서 돌리지 않는다(`workers/regex`): 링크 50개 묶음 단위, 대상 길이 2048자(넘으면 제외), 워커가 시작을 알린 뒤 200ms 를 넘기면 스레드를 끝내고 그 묶음의 링크를 전부 제외한다(보수적) |
| 예의 | 같은 호스트 요청 간격 `delayMs`(최소 500ms), 요청은 한 번에 하나(직렬), 총 시간 `maxCrawlSeconds` |
| 크기 상한 | 페이지 ≤ 200, 깊이 ≤ 3, 페이지당 100,000자, 조사원당 청크 ≤ 3000(넘으면 뒤 페이지를 버린다), 시작 URL ≤ 10. 하드 리밋이라 설정으로 올릴 수 없다 |
| 캐시 수명 | 키 `crawl_*.researcher_id`(조사원 삭제 시 함께 삭제), 범위 조사원 하나, 갱신 `refreshHours`, 크롤 대상 설정(시작 URL·도메인·깊이·페이지·패턴·청크 길이)이 바뀌면 폐기 후 재크롤, 지우는 쪽 서버(재크롤·삭제)와 관리자(`DELETE …/crawl`). 질의 단계 설정(`topK` · `minScore` · `perPage` · `refreshHours`)은 재크롤을 일으키지 않는다 |
| 임베딩 | 청크는 만든 모델 이름(`embedding_key`)을 같이 저장한다. 임베딩 모델을 바꾸면 다음 질의에서 **그 질의 안에서** 전부 다시 임베딩한다(청크 최대 3000개, 32개씩 호출, 총 15분 상한). 백필 · 질의 벡터 · 키는 작업 시작 때 한 번 읽어 고정한 같은 설정을 쓰고(호출 중 설정이 바뀌면 그 벡터를 버린다), 저장 · 질의하는 벡터는 1차원 · 유한값 · float32 범위 · 차원 일치를 검증한다. endpoint 만 바뀌고 모델 이름이 같으면 키가 같아 다시 임베딩되지 않는다(알려진 한계). 백필 UPDATE 는 읽은 텍스트와 같은 청크에만 적용한다 |
| 검색 | 코사인 순위는 DB 가 계산하고(`searchSql`) 쿼리 시한은 30초다. 차원이 다르거나 NaN · 무한대가 든 옛 행은 오류 없이 제외된다. 크롤 결과 INSERT 는 페이지의 청크를 `unnest` 한 번으로 넣는다 |
| 크롤 실패 | 첫 실패 뒤 60초 동안 질의는 크롤을 되풀이하지 않고 같은 오류를 돌려준다(관리자의 「지금 크롤」은 무시) |
| 인증 | 크롤러는 컨테이너 loopback 에서만 듣고, 토큰 `CRAWL4AI_API_TOKEN` 은 시작마다 새로 만들어 서버에 넘긴다([crawler.md](crawler.md)) |
| 로그 | 시험 실행 로그에는 수집된 조각이 평문으로 남는다(위 `augment_runs` 규칙과 같다) |

## 알려진 한계(실험으로 확인됨, 상세는 `test/20261113/dualcontext-it-experiments_report.md`)

* **임베딩 라우터는 경계 근처에서 틀린다.** 최소 유사도(기본 0.67)로 마땅한 조사원이 없는 질의를 걸러내지만 점수가 0.5~0.85 에 압축돼 있어 경계(0.67~0.69)의 질의는 오판한다(새 질의 24개 중 1~2개). 프로시저 단계는 최소 유사도를 0(거르지 않음)으로 두어 상위 M 개가 항상 채워지고, 기대 프로시저가 모두 선택된 질의는 실험 24개 중 소수였다.
* **고유 식별자 검색이 약하다(식별자 정확 검색으로 보완, 효과는 internals 참고).** CVE 번호 · 제품 모델명 같은 식별자는 임베딩 검색으로 정확히 찾지 못하는 경우가 있다(F2-2: CVE 3건 중 0건 검색). 키워드/전문 검색과 섞는 하이브리드가 필요하다.
* **표본이 작다.** 사전 정의 테이블은 큰 데이터셋의 300~600행 표본이라 일반 질문의 적중률은 낮다.
* **자료 길이.** 한 자료의 본문은 적재 때 1500자로 잘리고, 컨텍스트에는 `snippetChars` 만큼만 실린다(문장 경계에서 자르고 「…(이하 생략)」을 표시).
* **자료 단위 관련도 기준(`minScore` 0.72)은 측정 라벨이 미검증이다.** 서브에이전트가 읽고 낸 관련/무관 판정으로 정했고, embeddinggemma 에서만 재었다. 모델을 바꾸면 다시 재야 한다.
* **새 분야 조사원이 늘며 무관 질의의 오선택도 늘었다.** 무관 질의 12개 중 아무 조사원도 안 고른 것은 6개뿐이고, 자료 단위 기준을 거치고도 2개(`N2` 화분 · `N12` 영어 공부법)는 컨텍스트가 남는다. 남는 자료는 점수 0.75 안팎의 어림 자료이며 질의와 무관하다.
* **복합 질의 분해는 어미·쉼표 규칙이다.** 어미 목록에 없는 문장 구조는 나뉘지 않고, 목록에 있는 어미 뒤 쉼표는 하위 질문이 아닌 곳에서도 나뉠 수 있다. 하위 질문은 짧아 라우팅이 흔들린다(#30: 「14번의 Math.Floor」 조각이 농업 문제은행을 골랐고 자료 3행이 실렸다).
* **식별자 정확 검색은 순차 검색이다.** 행이 수천 개를 넘는 테이블에서는 `identifierSearch: false` 로 꺼야 한다.
* **KMMLU 분과는 이름과 내용이 어긋난다.** 식품 가공 분과에 금속(주철) 문제가 섞여 있어 식품 분과는 쓰지 않았다. 쓴 분과도 표본을 훑어 확인했을 뿐 전수 검수하지 않았다.
* **웹 검색 자료에는 유사도가 없어 자료 단위로 거르지 못한다.**

## 데이터셋 추출 · 토크나이저 한계(인수 검증 2026-11-27, `tests/reports/dataset-routing/20261127_192100_acceptance.md` (c))

표본: 같은 원문(제목 1 · 제목 줄 3 · 문단 7 · 4열 × 5행 표, 원문 단위 31개)을 PyMuPDF PDF · Chromium PDF · DOCX 로 만들어 재귀 청킹 최대 128 · 겹침 0 으로 적재했다. 고치지 않고 한계로 둔다.

| 항목 | 측정 | 영향 |
| --- | --- | --- |
| PDF 쪽 줄바꿈 | 두 PDF 모두 한국어 낱말 가운데 줄바꿈 3곳(`열교환\n기` · `주\n기` · `폐기\n한다`). 공백까지 같은 원문 단위 PyMuPDF 29/31 · Chromium 28/31(공백 무시 포함 31/31, 순서 31) | 끊긴 낱말은 식별자 · 문자열 검색에 걸리지 않고 토큰 수가 늘 수 있다. 임베딩 유사도는 공백 뺀 글 유사도 1.0000 이라 영향이 작다 |
| PDF 표 | 표 행이 한 줄로 남은 것 5행 중 2행. 셀 안에서 줄이 넘어간 3행(`Plate heat exchanger\nE-310` 등)은 행 구조가 사라지고 셀 구분 없이 공백으로 이어진다. 제목 줄도 마크다운 제목이 아니다(`markdown:false`) | 표 질의(값 · 단위 대응)는 청크 안에서 셀 대응을 잃는다. 표가 중요한 문서는 DOCX · CSV 로 올린다(DOCX 는 5/5 행이 마크다운 표로 남았다) |
| 호환 문자 | 두 PDF 모두 `µ`(U+00B5) → `μ`(U+03BC) 1곳 | 단위 문자열 일치 검색이 어긋날 수 있다 |
| 토크나이저 차이 | 내장(Qwen3.5 BPE) 기준 실제 청크 12개 합계 1,303 · 최대 128. 같은 청크를 `intfloat/multilingual-e5-small` 1,337(×1.026, 최대 137, 128 초과 5개) · `bert-base-multilingual-cased` 1,384(×1.062, 최대 144, 6개) · `Qwen3-Embedding-0.6B` 1,541(×1.183, 최대 173, 5개). 한국어가 많은 청크에서 차이가 가장 크다(내장 125 → Qwen3-Embedding 173, ×1.38). `google/embeddinggemma-300m` 은 gated 라 재지 못했다 | 내장 토크나이저로 자른 청크가 다른 모델 기준으로는 입력 한도를 넘을 수 있다. 화면은 「근사치」 경고만 낸다. 입력 한도가 작은 모델은 그 모델의 `tokenizer.json`(gated 는 HF 토큰 필요)으로 청킹하거나 최대 토큰에 여유(한국어 위주면 ×1.4 안팎)를 둔다 |

## 청킹 문장 단위 · 의미 청킹 한계(2026-11-28, `tests/reports/chunking/20261128_004026_sentence-chunking.md`)

* **문장 경계는 규칙이다.** 대문자 한 글자로 끝나는 문장(`plan B. Then`)은 이니셜로 보아 다음 문장과 잇는다. 폭이 고르지 않은 PDF(표 · 다단) 글의 짧은 줄은 경계로 본다. 마침표 없이 한국어 서술 종결로 끝나는 긴 줄이 낱말 가운데 접힘과 겹치면 가짜 경계가 된다(드묾).
* **한도를 넘는 문장은 자른다.** 표 행 · 코드 블록 · 아주 긴 문장이 최대 토큰보다 크면 칸 안 문장 끝 → 절 → 낱말 순으로 자르고 미리보기에 「한도를 넘는 문장」 수와 경고를 낸다. 이때 그 청크는 겹침도 보통 없다(마지막 문장이 겹침의 2배보다 큼).
* **기존 데이터셋을 다시 빌드하면 청크가 바뀐다.** 경계 규칙이 바뀌어 같은 설정이어도 청크 · 내용 해시가 달라지고 바뀐 청크는 다시 임베딩된다.
* **의미 청킹은 임베딩 서버 결정성에 기댄다.** 거리를 소수 넷째 자리로 반올림하지만 서버가 같은 글에 다른 벡터를 주면 문턱 근처 경계가 바뀔 수 있다. 벡터 캐시는 프로세스 메모리라 재시작하면 비워진다(빌드 재개는 커밋된 문서를 다시 자르지 않으므로 재개 중인 배치만 다시 부른다).
* **의미 청킹은 표본 3개 문서만 미리 본다.** 예상 추가 임베딩은 문장 단위 수 기준 상한이다(같은 창 글 중복 제거는 반영하지 않음).

## 되돌림은 조용하지 않다

라우팅 방법(임베딩 · LLM)이 실패하면 키워드 일치로 되돌아간다. 되돌림은 결과의 `researcherRouting` · `procedureRouting` 에
`embedding-failed(이유)->keyword...` 형태로 남고 시험 실행 화면에 보인다. LLM 라이터가 실패하면 컨텍스트 맨 앞에 실패 사실을 적고 기본 조립으로 대체한다.
조사원 수집이 실패하거나 관련 자료를 찾지 못하면 그 사실이 컨텍스트의 「찾지 못한 것」에 들어간다(그런 조사원에는 프로시저를 붙이지 않는다). 프로시저 라우팅이 하나도 고르지 못했는데 조사원에 활성 기본 프로시저가 있으면 그것이 붙고 `procedureRouting` 은 `default` 로 남는다.

## 프런트

UI 는 shadcn/ui 스타일 컴포넌트, Tailwind, Radix 를 쓴다(셀렉트는 네이티브 `<select>` 를 같은 스타일로 감쌌다).
화면 문자열은 전부 리소스 키이며 8개 언어 번들이 같은 키 집합을 가진다. 테마는 `styles.css` 의 `@theme` 토큰이다.

허용 로케이터:

| 로케이터 | 요소 |
| --- | --- |
| `nav[aria-label]` 안의 버튼, `aria-current="page"` | 왼쪽 메뉴와 현재 화면 |
| `role=main`, `role=heading` level 1 (`#page-title`) | 본문, 화면 제목 |
| `role=status`, `data-testid="service-state"` | 런타임 상태 줄 |
| `data-testid="researcher-item"`(`<a href="#researchers/<id>">`, `data-researcher-id` · `data-enabled`), `"procedure-item"`, `"writer-item"` | 목록 항목. 조사원 항목은 2줄(1줄 이름 · 개별 라우터 · 비활성 · 유형, 2줄 출처 · 프로시저 수 · 기본 프로시저 · 키워드)이고 각 줄은 한 줄로 잘리며 전체는 `title`. 하위 `researcher-item-name` · `-type` · `-detail` · `-router` · `-disabled` |
| `data-testid="researcher-filters"`, `"researcher-filter-q"`(검색 `type=search`), `"researcher-filter-type"`, `"-enabled"`, `"-procedure"`, `"-default"`, `"-router"`, `"-sort"`, `"researcher-filter-clear"` | 조사원 목록의 검색 폼. 조건은 AND, 검색어는 공백으로 나눈 낱말이 모두 이름 · 설명 · 키워드 · 출처에 들어야 한다. 바꾸면 1쪽으로 돌아간다 |
| `data-testid="researcher-total"`, `"researcher-list"`, `"researcher-list-empty"`, `"researcher-pager"`(`-prev` · `-next` · `-position`), `"researcher-new"`, `"researcher-back"`, `"researcher-view"`, `"researcher-notfound"` | 조사원 목록 총 개수(걸러지면 `맞는 수 / 전체 수`), 목록, 빈 상태, 20개 단위 페이징, 새로 만들기 링크, 뷰의 목록으로 링크 · 뷰 · 없는 id 안내 |
| `data-testid="routing-steps"`, `"routing-step"`, `"routing-individual"` | 시험 실행 · 실행 로그의 라우팅 단계별 기록과 개별 라우터 판정(`routing-individual` 의 `data-selected` 가 포함 여부). 옛 실행 기록에는 이 정보가 없어 나오지 않는다 |
| `data-testid="researcher-default-procedure-select"`, `"researcher-default-procedure"` | 조사원 폼의 「기본 프로시저」 단일 선택(연결된 프로시저 + 「없음」만, 연결을 해제하면 기본도 지워진다)과 목록 항목의 기본 프로시저 표시(있을 때만) |
| `data-testid="researcher-individual-router"` | 조사원 폼의 「개별 라우터 사용」 체크박스(켜면 `individual-steps` 편집기가 나온다) |
| `data-testid="routing-state"`, `"logged-state"`, `"pair-item"`, `"augmented-context"` | 시험 실행 결과와 로그 링크 |
| `data-testid="try-mode"`, `"try-mode-hint"`, `"pair-item-name"`(`pair-item` 의 `data-item`) | 시험 실행의 컨텍스트 모드 선택(값 `""` = 저장 설정 따름, 아니면 `classic`/`decompose`/`reevaluate` 를 `POST /augment` 의 `mode` 로 보냄)과 쌍의 아이템 이름 |
| `role=radio` `data-testid="plan-mode-classic"`·`"plan-mode-decompose"`·`"plan-mode-reevaluate"`, `"plan-mode"` | 계획 설정의 모드 3택(라디오의 설명은 `aria-describedby`) |
| `data-testid="plan-form"`, `"plan-maxlevels"`, `"plan-maxneeds"`, `"plan-maxitems"`, `"plan-max-provided-chars"`(500~20000, 옛 저장값에 없으면 `/plan/defaults` 의 값, 그것도 없으면 3000 으로 보이고 저장 시 함께 저장), `"plan-dedupe"`, `"plan-reeval"`(`data-active`), `"plan-reeval-inactive"`, `"plan-reeval-maxrounds"`, `"plan-reeval-passscore"`, `"plan-reeval-maxmissing"`, `"plan-reeval-maxnewitems"` | 계획 설정의 한도. 재평가 칸은 저장 모드가 reevaluate 가 아니어도 편집 가능하고 `plan-reeval-inactive` 안내가 붙는다 |
| `data-testid="plan-prompt-analyze"`·`-prerequisites`·`-dedupe`·`-evaluate` 와 각 `…-reset` | 프롬프트 4종과 칸별 「기본값으로」(`/plan/defaults` 의 값, 같으면 비활성) |
| `data-testid="plan-save"`, `"plan-saved"`, `"plan-error"`, `"plan-load-error"` | 저장, 저장됨, 저장 실패(400 이면 서버 검증 문장을 그대로, 아니면 일반 오류), 불러오기 실패 |
| `data-testid="run-list"`, `"run-item"`(`data-run-id` · `data-status`), `"run-item-id"`(`#<번호>`), `"run-item-query"`, `"run-item-researchers"`, `"run-item-status"`, `"run-item-source"`(`data-source="mcp"`, MCP 호출 항목에만 있다), 뷰 제목의 `"run-source"`(같은 조건) | 실행 로그 목록과 2줄 항목(링크, `#runs/<id>`). 1줄 `#번호 일시 | 질의`(번호는 실행 id, 뷰 화면 제목의 `#<id>` 와 같다), 2줄 선택된 조사원들. 두 줄 모두 한 줄 엘립시스이고 전체 내용은 `title` 로 노출 |
| `data-testid="run-total"`, `"run-list-empty"`, `"run-pager"`, `"run-pager-prev"`, `"run-pager-next"`, `"run-pager-position"` | 총 건수, 빈 목록, 페이징(pageSize 20, 「현재 쪽 / 전체 쪽」) |
| `role=search` `data-testid="run-filters"`, `"run-filters-hint"`, `"run-filter-researchers-select"`, `"run-filter-procedures-select"`, `"run-filter-researchers-chips"`, `"run-filter-procedures-chips"`, `"run-filter-chip"`(`data-name`), `"run-filter-clear"`, `"run-search-input"`, `"run-search-mode"` | 실행 로그 필터(조사원 · 프로시저 멀티 셀렉트와 칩, 서로 OR 이고 검색어와는 AND)와 검색(키워드 / 의미). 칩의 제거 버튼은 접근 가능한 이름 `<이름> 선택 해제` |
| `data-testid="run-back"`, `"run-detail"`(`data-status`), `"run-query"`, `"run-meta"`, `"run-status"`, `"run-error"`, `"run-delete"`, `"run-loading"` | 실행 로그 뷰 상단 요약(질의 전체, 시각 · 상태 · 소요 시간 한 줄, 삭제) |
| `data-testid="run-workbench"`(`data-expanded`), `"run-canvas-section"`, `"run-canvas"`(스크롤 region), `"run-canvas-svg"`(`data-orientation` · `data-nodes` · `data-edges`), `"run-canvas-orientation"` + `"-vertical"` · `"-horizontal"`(`aria-pressed`), `"run-canvas-zoom"` + `"-in"` · `"-out"` · `"-fit"` · `"-reset"`, `"run-canvas-legend"`, `"run-group-<n>"`(분류 그래프 틀, `data-group`), `"run-canvas-edge"`(`data-from` · `data-to` · `data-kind` = needs · derive · feed · flow · `data-active`) | 뷰 본체: 왼쪽 그래프 캔버스. 서브탭은 없다 |
| `data-testid="run-node-<키>"`(`role=button` · `aria-pressed` · `data-node-id` · `data-kind` = query · analyze · item · classic · answer · evaluate · final-before · final-after · `data-state` = done · running · pending · error · empty · `data-selected`) | 그래프 노드. 키는 서버 노드 키 규칙(`query` · `analyze` · `item:<id>` · `classic` · `answer:<r>` · `evaluate:<r>` · `answer:before` · `answer:after`). 포커스 가능(Enter · Space · 클릭) |
| `role=region` `data-testid="run-node-panel"`(`data-node-key` · `data-kind` · `data-expanded`), `"run-node-title"`, `"run-node-kind"`, `"run-node-state"`(`data-state`), `"run-node-ms"`, `"run-node-expand"`(`aria-pressed`), `"run-node-popout"`, `"run-node-inputs"` · `"run-node-outputs"`, `"run-node-link"`(`data-node-id`), `"run-node-doc-loading"` · `"-missing"` · `"-failed"` | 오른쪽 노드 상세 패널. 확대(`data-expanded`)하면 긴 본문 높이 제한이 풀리고 새 창은 `#runs/<id>/node/<인코딩된 키>`(노드만 전체 화면, `"run-node-screen"` · `"run-node-screen-to-run"` · `"run-node-screen-query"`) |
| `data-testid="run-node-<구역>"` — query: `-query-text` · `-query-plan` · `-query-settings`, analyze: `-analyze-result` · `-analyze-seed` · `-analyze-calls`, item: `-item-overview` · `-item-deps` · `-item-provided`(항목 `-provided-entry`) · `-item-routing` · `-item-pairs` · `-item-calls` · `-item-context`, classic: `-classic-routing` · `-classic-pairs` · `-classic-calls` · `-classic-context`, answer: `-answer-text` · `-answer-body` · `-answer-assemble` · `-answer-context` · `-answer-calls` · `-answer-compare`, evaluate: `-evaluate-judgement`(`-score` · `-rule` · `-reason` · `-stop` · `-error`) · `-evaluate-missing`(`-entry`) · `-evaluate-next`(`-items`) · `-evaluate-calls` | 노드 종류별 상세 구역(`<details>`, 접고 펼침). 호출 목록은 `run-call`(`data-seq` · `data-purpose`) 안에 `run-call-prompt` · `run-call-response` |
| `data-testid="run-routing"`, `"run-routing-none"`, `"run-routing-empty"`, `"run-procedure-routing"`, `"run-procedure-fallback"`(`data-researcher`) | 노드 상세의 라우팅 구역(조사원 라우팅 방법, 마땅한 조사원 없음, 기록 없음, 쌍별 프로시저 라우팅 기록, 기본 프로시저가 폴백으로 붙은 조사원 안내). 단계 · 점수표는 `routing-steps` · `routing-scores`. 점수표는 선택된 조사원만 바로 보이고(`routing-scores-researchers`), 제외된 조사원 점수는 접힌 `<details>`(`routing-scores-excluded-group`, 목록 `routing-scores-excluded`)에 둔다 |
| `data-testid="run-pair"`, `"run-pairs-empty"`, `"run-pair-item"`(`data-item`) | 노드 상세의 조사원 · 프로시저 구역(선택된 쌍과 근거 자료, 계획 모드 쌍에는 아이템 이름) |
| `data-testid="run-context"`(`data-format` = `markdown` 또는 `text`), `"run-context-empty"`, `"run-settings"` | 노드 상세의 만들어진 컨텍스트(마크다운 구문이 보이면 렌더하고 아니면 원문 그대로)와 질의 노드의 설정 스냅샷 |
| `role=status` `data-testid="plan-progress"`(`data-stage`) | 「계획 진행 중: <단계>」. 실행이 running 이고 `planProgress` 가 있고 계획이 멈추지 않았을 때(`plan` 이 없거나 부분 trace 라 `plan.stop` 이 `null`)만(실행 로그 뷰 요약 아래, 시험 실행 화면). 단계 라벨 7종(analyze · dependencies · build · answer · evaluate · reinforce · done) |
| `data-testid="plan-summary"`(`data-mode` · `data-stop`), `"plan-summary-items"`, `"plan-summary-levels"`, `"plan-summary-stop"` | 질의 노드의 계획 요약 한 줄(모드 · 아이템 수 · 단계 수 = level 최댓값 · 정지 사유 라벨 · 소요). `stop` 이 없을 때만 「진행 중」(실행이 running) 또는 「-」 |
| `data-testid="run-execution-plan"`(`data-mode`), `"run-execution-mode"`, `"run-execution-badge-<키>"`(maxlevels · maxitems · maxrounds · passscore · writer), `"run-execution-details"`, `"run-execution-mode-message"`, `"run-execution-nolimits"`, `"run-execution-limits"`, `"run-execution-row-<키>"` | 실행 상세 상단 「실행 계획」 줄. 모드 배지 · 한도 배지 · 펼치면 모드 설명과 한도 표(모드가 쓰는 한도만 행이 된다: classic 은 라이터뿐) |
| `data-testid="answer-before"`, `"answer-after"`, `"busy-state"` | 증강 전 · 후 최종 답변(시험 실행과 로그 상세 공통), 실행 중 표시. 답변 본문은 마크다운으로 렌더한다(`components/markdown`, react-markdown + GFM, 원문 HTML 은 렌더하지 않음) |
| `data-testid="split-method"`, `"split-maxparts"`, `"split-minchars"`, `"split-parttopk"`, `"split-prompt"` | 라우터 질의 분해 설정 |
| `data-testid="researcher-steps"`, `"procedure-steps"`, `"researcher-addtype"`, `"researcher-addstep"` (procedure 도 같음) | 라우터 단계 목록과 단계 추가. `researcher-*` 는 라우터 인스턴스 편집기(한 번에 한 라우터)의 것이다 |
| `data-testid="router-instance-select"`, `"router-instance-name"`, `"router-instance-usedby"`, `"router-instance-save"`, `"router-instance-delete"` | 라우터 인스턴스 편집기(선택 `<select>` 의 마지막 옵션이 「+ 새 라우터」) |
| `data-testid="group-<id>"` / `"group-new"` 와 `…-name`, `-description`, `-router`, `-procedure-router`, `-save`, `-delete`, `-count` | 조사원 그룹 줄(`group-new` 는 새 그룹 줄). `-count` 는 소속 조사원 수 · 기본 그룹 표시. 삭제는 기본 그룹과 소속 조사원이 있는 그룹에는 나오지 않는다 |
| `data-testid="researcher-group-select"` | 조사원 폼의 「소속 그룹」 `<select>` |
| `data-testid="routing-group"`(`data-group`) | 시험 실행 · 실행 로그의 그룹별 라우터 기록(그룹이 둘 이상이고 단계가 돈 그룹만) |
| `data-testid="<stage>-step-<n>"` 와 `…-type`, `-topk`, `-onerror`, `-minscore`, `-margin`, `-showscores`, `-allownone`, `-prompt`, `-parts` | 라우터 단계 하나(`stage` 는 `researcher`/`procedure`/`individual`, `n` 은 0부터; `individual` 은 조사원 편집 폼의 개별 라우터) |
| `data-testid="preview-query"`, `"preview-result"`, `"preview-selected"`, `"preview-step"`, `"preview-individual"`, `"preview-group"` | 라우팅 미리보기(`preview-individual` 은 개별 라우터 판정, `data-selected` 가 포함 여부, `preview-group` 은 그룹별 판정으로 그룹이 둘 이상일 때) |
| `data-testid="embedding-url"`, `"embedding-model"`, `"chat-url"`, `"chat-model"` | AI 서버 입력 |
