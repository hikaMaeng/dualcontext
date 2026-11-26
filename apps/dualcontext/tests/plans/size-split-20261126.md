# 시험 계획: 크기 인자를 질의 분해의 최상위 아이템이 나눠 갖는다(2026-11-26)

요구(사용자): 「현재 mcp인자로는 출력제한이 있잖아 1,500·4,000·12,000 이 세가지 제약을 질의 분해에 적요해보자. 12000 출력기준 질의분해가 3개라면 각 서브 질의 컨텍스트 생성은 4000제한을 각각 나눠가져야한다.」

| 기준 | 수단(외부 기준) |
| --- | --- |
| 세 크기 모두에서 최상위 상한 = 크기 / 최상위 수 - 50(제목 자리) | 실행 로그의 아이템 `cap`: `test/20261126/size-split/run.mjs` |
| 최상위 글 ≤ 자기 상한, 이어 붙인 최종 ≤ 크기, 끝의 최종 맞춤은 손대지 않음 | 원본 `@huggingface/tokenizers` 와 실행 로그의 `budget` |
| 2차 아이템의 상한은 크기가 없을 때와 같다 | 같은 검사의 크기 없는 실행과 대조 |
| 수정 전 이미지에서 실패하고 수정 후 통과 | 같은 스크립트를 두 이미지의 격리 인스턴스에 실행 |
| 보강 몫 · 작은 창 · 바닥, 아이템 맞춤의 MCP `note:` | 단위 시험(도메인 `budget`, 앱 `envelope`) |
| 기존 동작 유지 | 전체 시험, 격리의 라이터 · 예산 · 구성 검사, 헤드리스 브라우저 |
| 실제 모델에서의 배분과 품질 | 배포 서버에서 `decompose` · `large` 실행 하나: 상한, 토큰, 맞춤 방법, 남긴 표기, 핵심 낱말 |

## 절차

```sh
npm run build && npm test && npm run lint
docker compose build dualcontext
docker run -d --init --name dualcontext-budget-test -p 127.0.0.1:18199:18081 --add-host host.docker.internal:host-gateway <이미지>
node test/20261126/size-split/run.mjs http://127.0.0.1:18199 before   # 수정 전 이미지
node test/20261126/size-split/run.mjs http://127.0.0.1:18199 after    # 새 컨테이너, 수정 후 이미지
# 새 컨테이너마다: writer-dup/run.mjs, writer-fail/run.mjs, 20261125/budget/run.mjs + 20261126/composition/run.mjs
npm run deploy dualcontext
HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261125/budget/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
LIVE_RUN=357 HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261126/composition/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
# 실제 모델: POST /api/admin/augment {mode: "decompose", size: "large", plan: {maxItems: 5, maxLevels: 2, maxNeedsPerItem: 2, gapCheck: "on"}}
```

## 재지 않는 것

* classic 모드의 생성 상한(이전과 같이 만든 뒤 한 번 줄인다).
* `reevaluate` 의 실제 모델 실행.
* small · medium 의 실제 모델 실행(격리 가짜 모델로만 본다).
