# 시험 계획: 창 기준 최소 제약과 토큰 구성(2026-11-26)

설계: `apps/dualcontext/docs/context-budget.md`, `apps/dualcontext/docs/token-composition.md`.

| 요청(사용자 문장) | 수단(외부 기준) |
| --- | --- |
| "최종 출력에 대한 요약만 강제적" | `size` 없는 실행은 축약 호출 0, `size` 를 준 실행만 최종 컨텍스트 ≤ 크기 상한(원본 토크나이저): `test/20261125/budget/run.mjs` |
| "나머지 제약은 모델의 컨텍스트 크기 때문에 무조건 실시되는 최소한의 제약" | 150k 창의 몫 표 그대로(`result.json`): 의존 3개 33,333, 의존 없는 최상위 2개 각 50,000. 8,000 · 32,000 고정 상한이 없다. 템플릿 라이터는 자료를 줄이지 않고, 모델 라이터는 창에 남은 몫을 넘을 때만 줄인다 |
| "동작이 보장되는 범위" | 서버가 받은 어떤 채팅 프롬프트도 입력 한도(창 − 추론 몫)를 넘지 않는다(작은 창의 가짜 서버) |
| "현재 내가 지정해준 모델은 최대 컨텍스트가 150k" | 배포 서버의 AI 서버 설정이 150000(`GET /api/admin/ai-server`), 실제 모델 실행의 `budget.limits.window` = 150000 |
| "각 노드나 공정이 전체 토큰 소비중 얼마를 차지하는지"(앞 요청) | 구성의 합 = 장부(`usage.entries`)에서 따로 더한 값, 비중 합 = 1, 라우터 토큰 = 가짜 서버가 받은 라우터 요청의 합, 화면의 표 = API |

## 대상

배포한 이미지 그대로의 격리 인스턴스(`127.0.0.1:18199`)와 가짜 모델 서버(`127.0.0.1:18198`), 배포 서버(`127.0.0.1:18081`, 화면 · 실제 모델 실행).

## 절차

```sh
npm run build && npm test && npm run lint
bash .codex/skills/{monorepo-architecture-guard,docker-compose-module-design}/scripts/check-*.sh
bash .codex/skills/package-docs-graph/scripts/check-docs.sh --include-apps
bash .codex/skills/i18n-resource-map/scripts/check-i18n.sh
npm run deploy dualcontext
docker run -d --init --name dualcontext-budget-test -p 127.0.0.1:18199:18081 --add-host host.docker.internal:host-gateway dualcontext-root-dualcontext:latest
node test/20261125/budget/run.mjs http://127.0.0.1:18199
node test/20261126/composition/run.mjs http://127.0.0.1:18199
HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261125/budget/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261126/composition/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
node test/20261125/budget/live-run.mjs <실행 번호>
docker rm -f -v dualcontext-budget-test
```

## 재지 않는 것

* 컨텍스트 품질(상한을 푼 것이 답을 낫게 하는지), 모델 축약의 의미 보존.
* 추론이 추론 몫(8,000)을 넘는 경우.
* 150k 에 가까운 실제 프롬프트(실제 모델 실행의 프롬프트는 수천 토큰이다).
