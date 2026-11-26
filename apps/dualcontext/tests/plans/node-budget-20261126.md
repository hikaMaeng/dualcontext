# 시험 계획: 노드 예산 명세(2026-11-26)

요구(사용자 명세): ① 최종 출력 제한을 1차 아이템이 나눠 갖는다. ② 라이터 창 = 모델 컨텍스트(150k) − 프롬프트 1k − 출력 여유(33%) − 조사원 결과 제한(x) − 의존 컨텍스트 제한(y) > 0, x : y1 : y2 … = 1 : 1 : 1(의존 2개면 각 33k). ③ 노드 글은 상한으로 요약돼야 하며 라이터 프롬프트의 제약과 정적 검사로 지킨다. ④ 이 관계는 전파되지 않는다. ⑤ 라우터가 선정한 조사원이 N개면 조사원 하나의 출력은 조사원 예산의 1/N 이고, 라이터는 취합할 때 넘는 조사원을 자른다.

| 기준 | 수단(외부 기준) |
| --- | --- |
| 150k 창의 틀 1,000 · 여유 49,500 · 입력 99,500, 의존 2개면 33,166 | 실행 로그의 `budget.limits` · `cap`: `test/20261126/node-budget/run.mjs` |
| 2차 상한은 부모의 몫이고 1차의 상한이 전파되지 않는다 | 같은 검사(150k · 1차 4개 · large) |
| 조사원 결과를 입력 예산 / (1 + 의존 수)로 줄인다 | 같은 검사(창 8000, 자료 약 8.2k 토큰) |
| 라이터 프롬프트가 자기 상한을 알리고, 글은 상한 안 | 가짜 서버가 받은 프롬프트, 원본 `@huggingface/tokenizers` |
| 받은 라이터 프롬프트 ≤ 창 − 출력 여유 | 가짜 서버가 받은 프롬프트, 원본 토크나이저 |
| 조사원 몫 = 조사원 예산 / 선정 수, 넘는 조사원만 자름(일괄 · 쌍별 · 템플릿) | `test/20261126/researcher-share/run.mjs`: 가짜 서버가 받은 프롬프트의 조사원별 자료를 원본 토크나이저로 센다 |
| 수정 전 이미지에서 실패 | 같은 스크립트를 두 이미지에 실행 |
| 기존 동작 | 전체 시험, 격리의 크기 배분 · 라이터 · 예산 · 구성 검사, 헤드리스 브라우저 |

몫이 바뀌었으므로 기존 격리 검사의 기대값(150k 몫 표, 창 4000 · 8000 의 수치)을 새 명세에 맞춰 고쳤다.

## 절차

```sh
npm run build && npm test && npm run lint
docker compose build dualcontext
docker run -d --init --name dualcontext-budget-test -p 127.0.0.1:18199:18081 --add-host host.docker.internal:host-gateway <이미지>
node test/20261126/node-budget/run.mjs http://127.0.0.1:18199 before|after   # 이미지마다 새 컨테이너
# 새 컨테이너마다: size-split, writer-dup, writer-fail, budget + composition
npm run deploy dualcontext
HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261125/budget/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
LIVE_RUN=<번호> HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261126/composition/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
```

## 재지 않는 것

* 실제 모델의 LLM 라이터가 출력 제한 지시를 지키는지(배포 서버의 활성 라이터는 템플릿).
* 실제 모델에서 잘린 자료로 만든 글의 품질.
