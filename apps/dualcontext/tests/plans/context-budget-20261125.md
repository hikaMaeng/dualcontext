# 시험 계획: 컨텍스트 예산과 최종 축약(2026-11-25)

요청 문장(그대로)과 확인 수단. 설계: `apps/dualcontext/docs/context-budget.md`.

| 요청(사용자 문장) | 수단(외부 기준) |
| --- | --- |
| "질의 분해: 독립실행. 컨텍스트 예산 범위 밖" | 분해 호출(analyze · prerequisites · dedupe)에는 상한 · 맞추기가 없다: `run.mjs` 의 장부에서 단계 `fit` 의 요청은 축약 프롬프트 수와만 같다 |
| "의존노드가 많으면 컨텍스트 양이 많은 상태에서 종합해야하므로 오버플로우 위험" | `run.mjs` 3: 창 8000 · 의존 6개 노드에서 서버가 받은 어떤 채팅 프롬프트도 8000 토큰(원본 토크나이저)을 넘지 않는다. 4: 창 4000 에서 창을 넘는 프롬프트는 서버로 나가지 않는다 |
| "모든 노드는 라이터가 최종 출력의 크기 제한을 갖는게 합당" | `run.mjs` 3: 만들어진 모든 아이템 컨텍스트 ≤ 자기 상한(원본 토크나이저로 센 값) |
| "1번 노드가 3개의 노드에 의존 … (창 − 자기 몫)/3 의 제약" | `run.mjs` 3: 의존 6개 노드의 의존 글 하나의 상한 = `floor(root / 6)`, root = 창의 2/3 (사용자 예: 150k 에서 자기 50k · 의존 100k). 최상위 상한 = `min(노드 상한, root / 최상위 수)` |
| "사용하려는 모델의 최대 컨텍스트 정보만 있으면 쉽게 역산" · "AI 설정에 컨텍스트만 추가" | `run.mjs` 처음: AI 서버 설정에 `contextTokens`(기본 150000, 1000 은 거절, 빼면 유지). 창 0 이면 예산 없음(5) |
| "mcp호스트에게 전달할 컨텍스트의 양은 … 적게, 보통, 많이 같은 추상적인 개념, 그 양은 내부에서 정의" | `run.mjs` 2 · 5 · 6: `size`(small · medium · large)만 받고 토큰 수는 받지 않는다. MCP 400(모르는 값), 머리 `size=` |
| "양에 대한 인자가 오면 … 중요한 명사나 수치를 잘 보존하면서 해당되는 사이즈로 줄이는 축약" | `run.mjs` 2: 최종 컨텍스트 ≤ 1500 토큰(원본 토크나이저), 기록의 이전 · 이후 = 센 값, 지어낸 수는 다시 시키고 최종에 없다, 질의 표기 남긴 수가 기록된다. `fit/index.test.ts`(도메인): 표기 추출 · 80% 기준 · 새 수 · 덜어내기 |
| "현재는 마지막에 모아진 컨텍스트를 그냥 방출" → 양 인자가 없으면 그대로 | `run.mjs` 1 · MCP: `size` 가 없으면 줄이지 않고 축약 호출 0, 머리에 `size` · `note` 없음 |

## 대상

배포한 이미지 그대로 띄운 **격리 인스턴스**(`127.0.0.1:18199`, 새 익명 볼륨)와 가짜 모델 서버(`127.0.0.1:18198`). 가짜 서버는 라이터에 일부러 긴 글(90줄)을 내게 해 상한을 넘기고, 축약 호출은 자료의 앞쪽 줄을 목표 글자 수까지 돌려주며(한 번은 지어낸 수를 넣는다), 서버 usage 는 글자 수를 보고한다(어느 쪽을 썼는지 드러나게). 토큰 대조의 외부 기준은 원본 `@huggingface/tokenizers`(Qwen3.5)다. 배포 서버(`127.0.0.1:18081`)는 화면 · 실제 모델 실행에만 쓴다.

## 절차

```sh
npm run build && npm test && npm run lint
bash .codex/skills/{monorepo-architecture-guard,docker-compose-module-design}/scripts/check-*.sh
bash .codex/skills/package-docs-graph/scripts/check-docs.sh --include-apps
bash .codex/skills/i18n-resource-map/scripts/check-i18n.sh
npm run deploy dualcontext
docker run -d --init --name dualcontext-budget-test -p 127.0.0.1:18199:18081 --add-host host.docker.internal:host-gateway dualcontext-root-dualcontext:latest
node test/20261125/budget/run.mjs http://127.0.0.1:18199
HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261125/budget/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
node test/20261125/budget/live-run.mjs        # 실제 모델(배포 서버, 실행 로그에 남는다)
docker rm -f -v dualcontext-budget-test
```

## 재지 않는 것

* 모델 축약의 **의미 보존**(조건 · 부정 · 인과). 표기(수치 · 식별자 · 출처 번호)의 글자 일치만 잰다.
* 추론 토큰이 창에 주는 압력(출력 · 추론은 몫으로 남길 뿐 호출 전에 확인하지 못한다).
* 보강 라운드에서 최상위가 예상보다 늘어 조립이 몫을 넘는 경우.
* 속도(축약 호출이 실행 시간에 더하는 것)는 실제 모델 실행 한 건의 값만 기록한다.
