# 시험 계획: 크롤러를 합친 단일 컨테이너(2026-11-27)

요청(원문): 「컨테이너를 하나로 병합하고 싶다. 방법을 강구하고 이후 클로러 업데이트에도 잘 대응하면서도 여전히 하나의 컨테이너를 유지보수하기 쉽게 개선하라」

| 기준 | 수단(외부 기준) |
| --- | --- |
| compose 서비스 · 실행 컨테이너가 하나 | `docker compose config --services`, `docker ps -a` |
| 크롤러 버전은 한 곳, 후보 버전을 운영과 분리해 검사 | `npm run crawler:check`(일회용 컨테이너) |
| 상류 이미지의 모양이 바뀌면 빌드가 사유와 함께 실패 | 상류 0.9.5 이미지를 변형해 `prepare-image.sh` 실행 |
| 크롤러가 DB · 볼륨 · 서버 환경에 접근하지 못함 | `docker exec -u appuser` 로 직접 시도 |
| 크롤러 장애가 서버를 끝내지 않고 복구됨 | supervisord 강제 종료 |
| 기존 데이터 보존 | 병합 전 `pg_dump` 와 표별 행 수, 병합 후 같은 질의 |
| 크롤러 조사원이 배포 서버에서 동작 | 관리자 API 와 헤드리스 브라우저의 「지금 크롤」 |
| 기존 동작 유지 | 타입 검사, 단위 시험, 저장소 검사 4종 |

## 절차

```sh
npm run lint && npm run test
npm run crawler:check
npm run deploy dualcontext
HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261127/single-container/browser.mjs http://127.0.0.1:18081
node .codex/skills/headless-browser-test/scripts/run-headless-browser-test.mjs --url http://127.0.0.1:18081
```

## 재지 않는 것

* 0.9.5 가 아닌 Crawl4AI 버전.
* 크롤 부하 중의 메모리 상한(`mem_limit` 4g)과 OOM 시 종료 순서.
* 빈 볼륨이 아닌 Linux 호스트에서의 배포.
