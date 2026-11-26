# 시험 계획: 라이터 실패 표지 보존(2026-11-26)

결함: 모델 라이터가 실패해 템플릿 조립으로 대체한 글이 상한을 넘으면, 크기 맞춤이 실패 표지를 덜어내 정상 결과처럼 보였다.

요구(`docs/constraints.md`): 「LLM 라이터가 실패하면 컨텍스트 맨 앞에 실패 사실을 적고 기본 조립으로 대체한다.」

| 기준 | 수단(외부 기준) |
| --- | --- |
| 대체 글이 맞춤을 거쳐도 컨텍스트에 표지가 한 번 있고 거절 이유가 있다 | 가짜 모델 서버가 라이터 요청을 400 으로 거절, 실행 로그: `test/20261126/writer-fail/run.mjs` |
| 컨텍스트 ≤ 상한(노드 상한, `size=small` 의 1,500) | 원본 `@huggingface/tokenizers` 로 센다 |
| 수정 전 이미지에서 실패하고 수정 후 통과 | 같은 스크립트를 두 이미지의 격리 인스턴스에 실행 |
| 덜어내기 · 모델 축약 · 여러 표지 · 상한 안 · 결정적 축소 | 도메인 단위 시험 `server/fit` |
| 기존 동작 유지 | 전체 시험, 격리의 자료 중복 · 예산 · 구성 검사, 헤드리스 브라우저 |

## 절차

```sh
npm run build && npm test && npm run lint
docker compose build dualcontext
docker run -d --init --name dualcontext-budget-test -p 127.0.0.1:18199:18081 --add-host host.docker.internal:host-gateway <이미지>
node test/20261126/writer-fail/run.mjs http://127.0.0.1:18199 before   # 수정 전 이미지
node test/20261126/writer-fail/run.mjs http://127.0.0.1:18199 after    # 새 컨테이너, 수정 후 이미지
node test/20261126/writer-dup/run.mjs http://127.0.0.1:18199 regress-notice   # 새 컨테이너
node test/20261125/budget/run.mjs http://127.0.0.1:18199                      # 새 컨테이너
node test/20261126/composition/run.mjs http://127.0.0.1:18199
npm run deploy dualcontext
HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261125/budget/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
LIVE_RUN=357 HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261126/composition/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
```

## 재지 않는 것

* 실제 모델의 라이터 실패.
* 의존하는 아이템에 건네는 글(`provided`)에서의 표지 보존(이번 수정의 대상이 아니다).
