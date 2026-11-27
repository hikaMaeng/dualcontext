# 내장 크롤러(단일 컨테이너)

「사이트 크롤러」 조사원이 쓰는 헤드리스 브라우저(Crawl4AI, Apache-2.0)는 **dualcontext 컨테이너 안에서** 돈다. 컨테이너는 하나, 볼륨도 하나다.

## 크롤러 버전 올리기

버전이 적힌 곳은 `docker/Dockerfile` 의 `ARG CRAWL4AI_VERSION` **한 곳**이다.

```sh
npm run crawler:check -- <새 버전>   # 일회용 컨테이너에서 빌드 · 계약 검사(운영 스택은 그대로)
# crawler-check status=ok 이면 ARG 값을 바꾸고
npm run deploy dualcontext
```

| 실패한 곳 | 뜻 | 고칠 곳 |
| --- | --- | --- |
| 빌드의 `crawler-contract:` 줄 | 상류 이미지의 모양(Debian 릴리스, `/app` 파일, `appuser` uid, supervisord 설정, `GUNICORN_BIND`, 브라우저 위치, 쓰기 폴더)이 바뀜 | `docker/crawler/prepare-image.sh` 와 그 가정을 쓰는 파일 |
| `crawl-contract` · `crawl-requires-token` · `crawler-blocks-internal-address` | REST 요청 · 응답 · 인증 · SSRF 동작이 바뀜 | `src/server/collect/crawler/client` |
| `crawler-no-*` · `server-sudo-only-start` | 계정 분리가 깨짐. **통과시키려고 검사를 낮추지 않는다** | `docker/crawler/`, `docker/entrypoint.sh` |
| `crawler-restarts` · `no-orphan-processes` · `clean-stop` | 프로세스 감독이 새 버전과 안 맞음 | `docker/crawler/supervise.sh` · `start.sh` |

Debian 이 `bookworm` 에서 바뀐 버전은 바로 올릴 수 없다. 기존 DB 클러스터의 문자열 정렬(glibc)과 컴파일한 한국어 분석기가 그 릴리스에 묶여 있다. `Dockerfile` 의 `korean` 단계 베이스, PGDG 저장소, `prepare-image.sh` 의 검사를 함께 바꾸고 DB 재색인 계획을 세운다.

## 구성

| 경로 | 계약 |
| --- | --- |
| `docker/Dockerfile` | 최종 단계 = 상류 `unclecode/crawl4ai` 이미지. 그 위에 PostgreSQL 17 + pgvector(PGDG apt), 앞 단계에서 컴파일한 mecab-ko · textsearch_ko, Node, 서버 번들 |
| `docker/crawler/prepare-image.sh` | 빌드 때 상류 가정 검사, 계정 분리, 상류 환경 변수 저장(`/opt/crawler/upstream.env`) |
| `docker/crawler/start.sh` | `appuser` 로 실행. 환경 복원 → 루프백 바인딩 → 상류 `entrypoint.sh` 를 그대로 실행 |
| `docker/crawler/supervise.sh` | `postgres` 로 실행. 크롤러가 끝나면 1→30초 간격으로 다시 시작 |
| `docker/crawler/sudoers` | 이미지의 유일한 권한: `postgres` → `appuser` 로 `start.sh` 실행만 |
| `docker/entrypoint.sh` | PostgreSQL → 크롤러 → Node 순서. PostgreSQL · Node 종료는 컨테이너 종료, 크롤러 종료는 재시작 |
| `docker/healthcheck.sh` | 서버 `/health`(DB 왕복 포함)와 크롤러 `/health` 둘 다 |
| `scripts/crawler-check/` | 버전 계약 검사 |

## 격리

한 컨테이너라 크롤러와 DB · 서버가 네트워크 · 파일 시스템을 공유한다. 크롤러는 임의의 공개 웹 페이지를 `--no-sandbox` Chromium 으로 열므로 다음으로 막는다.

| 대상 | 방법 |
| --- | --- |
| DB | TCP 리스너 없음. unix 소켓 권한 `0700`(`postgres` 만) |
| 볼륨(DB 파일, `workspace` 소스) | 마운트 루트 `0750`. 크롤러는 `appuser`(uid 10001) |
| 서버 프로세스의 환경(API 키) | 계정이 달라 `/proc/<pid>/environ` 을 못 읽음. sudo 가 환경을 초기화함 |
| 크롤러 API | 컨테이너 `127.0.0.1:11235` 에서만 들음. 토큰은 시작마다 새로 만듦 |
| 자원 | 컨테이너 `mem_limit`(기본 4g, `DUALCONTEXT_MEM_LIMIT`). 크롤러 프로세스는 `oom_score_adj=800` 이라 메모리가 모자라면 먼저 종료 대상 |

남는 위험:

* 크롤러가 뚫리면 `127.0.0.1:18081`(인증 없는 관리자)에 닿을 수 있다. 컨테이너를 나눴을 때도 프로젝트 네트워크로 닿던 위험이고, 지금은 내부 listener(`PORT+1`)도 포함된다. Crawl4AI 의 SSRF 차단과 서버의 `guard` 에 기댄다.
* 커널 · 컨테이너 수준 격리는 컨테이너 둘일 때보다 약하다(같은 PID · 네트워크 · mount namespace).
* `mem_limit` 은 컨테이너 전체에 걸린다. DB 와 서버 사용량이 커지면 값을 올린다.

## API(Crawl4AI 에서 쓰는 것)

| 경로 | 인증 | 용도 |
| --- | --- | --- |
| `GET /health` | 없음 | `HEALTHCHECK` |
| `POST /crawl` | `Authorization: Bearer <CRAWL4AI_API_TOKEN>` | `{ urls:[url], browser_config, crawler_config }` → `{ success, results:[{ success, status_code, redirected_url, markdown:{raw_markdown, fit_markdown}, links:{internal[]}, metadata:{title}, error_message }] }` |

크롤러는 URL 하나를 렌더링할 뿐이다. 깊이 · 도메인 · robots.txt · 간격 · 상한 · 캐시는 서버의 `collect/crawler` 가 정한다.

## 환경 변수

| 이름 | 기본 | 뜻 |
| --- | --- | --- |
| `CRAWL4AI_*` | 상류 기본 | `docker/.env` 에 적으면 크롤러까지 전달된다(`CRAWL4AI_PORT` · 바인딩은 `start.sh` 가 고정) |
| `CRAWL4AI_API_TOKEN` | 시작마다 임의 값 | 서버에는 entrypoint 가 같은 값을 넘긴다 |
| `DUALCONTEXT_CRAWLER_URL` | `http://127.0.0.1:11235` | 서버가 부르는 주소 |
| `DUALCONTEXT_MEM_LIMIT` | `4g` | 루트 `.env`. 컨테이너 메모리 상한 |
