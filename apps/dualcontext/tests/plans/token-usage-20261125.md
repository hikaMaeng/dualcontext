# 시험 계획: 토큰 사용량 계측(2026-11-25)

요청 문장(그대로)과 확인 수단. 설계: `apps/dualcontext/docs/token-usage.md`.

| 요청 | 수단(외부 기준) |
| --- | --- |
| "고속으로 동작하는 토크나이저를 라이브러리로 추가" | `packages/tokenizer` 시험: 원본 `@huggingface/tokenizers` 와 토큰 수 일치. 속도: `test/20261125/tokens/bench.mjs` |
| "여러 상황에서 입력 토큰, 출력 토큰을 측정" | `server/tokens/ledger/index.test.ts`, `run.mjs`: 장부 합 = 가짜 모델 서버가 보낸 값의 원장 |
| "모든 노드는 자신이 소비한 토큰을 알고" | `run.mjs`: 노드 문서의 호출 토큰 = 원장. `browser.mjs`: 노드 패널 · 그래프 노드 |
| "전체 처리에서 어떤 구조로 토큰이 소비되었는지" | `browser.mjs`: 노드별 합 = 전체, 단계 · 조사원 표 |
| "최종적으로 출력된 컨텍스트는 또한 어느정도의 토큰" | `run.mjs`: `usage.context.tokens` · MCP `context_tokens` = 원본 토크나이저가 센 값 |

## 대상

배포한 이미지 그대로 띄운 **격리 인스턴스**(`127.0.0.1:18199`, 새 익명 볼륨)와 가짜 모델 서버(`127.0.0.1:18198`).
실사용 배포(`127.0.0.1:18081`)는 설정을 바꾸지 않고 읽기만 한다: 가짜 임베딩이 조사원 임베딩 캐시를 덮지 않게 하고, 이 시험 시각에 실제 AI 서버(`:18180`)가 응답하지 않았기 때문이다.

## 절차

```sh
npm run build && npm test && npm run lint
npm run deploy dualcontext
docker run -d --init --name dualcontext-tokens-test -p 127.0.0.1:18199:18081 --add-host host.docker.internal:host-gateway dualcontext-root-dualcontext:latest
node test/20261125/tokens/run.mjs http://127.0.0.1:18199
HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261125/tokens/browser.mjs http://127.0.0.1:18199 2 http://127.0.0.1:18081
node test/20261125/tokens/bench.mjs
docker rm -f -v dualcontext-tokens-test
```

## 재지 않는 것

실제 추론 서버의 `usage` 와의 대조, 어림값과 운영 모델 토크나이저의 일치, 계측이 실행 시간에 주는 영향.

## 추가: 실제 모델 대조와 화면 변경

| 요청 | 수단 |
| --- | --- |
| "실제 모델로 토큰 값 대조" | `live-probe.mjs`(직접 요청), `live-run.mjs`(배포 서버 실행의 장부) |
| "임베딩 모델 사용은 별도로 계측" | `run.mjs`: 채팅 · 임베딩 각각 원장과 일치, MCP `embedding_tokens` |
| "각 호출은 그때의 서버와 모델을 기억" | 장부 시험(서버 · 모델 변경), `run.mjs`: 모든 요청 · 노드 호출의 서버 · 모델 |
| "화면표시는 간략히 토큰수만 ... 마우스오버에 상세" | `browser.mjs`: 수만 보임, 올리면 상세. `live-browser.mjs <실행 번호>` |

`live-run.mjs` 의 실제 실행은 실행 로그에 남는다. 재지 않는 것 중 "실제 추론 서버의 usage 와의 대조" 는 이 추가에서 잰다.
