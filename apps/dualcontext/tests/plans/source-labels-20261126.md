# 시험 계획: 출처 번호가 아이템 사이에서 겹치지 않는다(2026-11-26)

결함: 실행 #355 의 컨텍스트에서 `R23-1`~`R23-3`, `R7-1`~`R7-5` 가 각각 서로 다른 자료를 가리킨다(`apps/dualcontext/tests/reports/token-composition/20261126_134000.md`).

| 기준 | 수단(외부 기준) |
| --- | --- |
| 번호 하나는 자료 하나만 가리킨다 | 실행 로그의 컨텍스트 글에 적힌 「[번호] 제목 + 본문 첫 줄」을 모아 번호마다 하나인지 본다: `test/20261126/labels/run.mjs`. 수정 전 실행 #355 에서 실패하고 수정 후 실제 모델 실행에서 통과해야 한다 |
| 같은 자료는 번호 하나만 갖는다 | 같은 검사에서 실행의 자료(`pairs`)와 글의 블록을 대조한다 |
| 실행마다 번호표 하나, LLM 실패 대체 조립 포함 | 단위 시험(도메인 `write`, 앱 `augment` · `writer`) |
| 기존 동작 유지 | 전체 시험, 격리 인스턴스의 예산 · 구성 · 브라우저 검사 |

## 대상

배포한 이미지의 격리 인스턴스(`127.0.0.1:18199`, 가짜 모델)와 배포 서버(`127.0.0.1:18081`, 템플릿 라이터 · 실제 모델).

## 절차

```sh
npm run build && npm test && npm run lint
npm run deploy dualcontext
node test/20261125/budget/run.mjs http://127.0.0.1:18199
node test/20261126/composition/run.mjs http://127.0.0.1:18199
HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261125/budget/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
LIVE_RUN=<번호> HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261126/composition/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
node test/20261126/labels/run.mjs http://127.0.0.1:18081 355 <번호>
node test/20261125/budget/live-run.mjs <번호>
```

## 재지 않는 것

* LLM 라이터(2번)의 글: 입력에 번호를 싣지 않으므로 모델이 지어 쓴 번호는 이 변경의 대상이 아니다. 격리 인스턴스의 실행은 이 라이터라 번호 검사를 하지 않는다.
* 수정 전에 저장된 실행 로그의 번호(고쳐 쓰지 않는다).
