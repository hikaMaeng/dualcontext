# 시험 계획: LLM 라이터의 자료 중복 삽입(2026-11-26)

결함: 조사원 하나에 분석 관점(프로시저)이 둘 이상이면 LLM 라이터 프롬프트가 같은 자료를 쌍마다 실었다. 자료 몫(`materialsCap` · `trimMaterials`)은 조사원마다 한 번만 세므로 프롬프트가 입력 한도를 넘어 전송이 막히고 템플릿 조립으로 대체됐다.

요구(`docs/context-budget.md` 「라이터에 건네는 자료」): 모델 라이터의 자료는 호출의 창에 남은 몫 안으로 들어간다.

| 기준 | 수단(외부 기준) |
| --- | --- |
| 서버가 받은 라이터 프롬프트에 되풀이된 자료 줄이 없고 두 관점이 있다 | 가짜 모델 서버가 받은 프롬프트: `test/20261126/writer-dup/run.mjs` |
| 그 프롬프트 ≤ 입력 한도(창 4000 → 3667) | 원본 `@huggingface/tokenizers` 로 센다 |
| 컨텍스트가 모델 라이터의 글이고 대체 조립이 아니다 | 실행 로그 |
| 수정 전 이미지에서 실패하고 수정 후 통과 | 같은 스크립트를 두 이미지의 격리 인스턴스에 실행 |
| 관점이 여럿이어도 자료는 한 번, 자료 없는 쌍은 (없음) | 단위 시험 `server/writer/index.test.ts` |
| 기존 동작 유지 | 전체 시험, 격리 인스턴스의 예산 · 구성 · 브라우저 검사 |

## 절차

```sh
npm run build && npm test && npm run lint
docker compose build dualcontext
docker run -d --init --name dualcontext-budget-test -p 127.0.0.1:18199:18081 --add-host host.docker.internal:host-gateway <이미지>
node test/20261126/writer-dup/run.mjs http://127.0.0.1:18199 before   # 수정 전 이미지
node test/20261126/writer-dup/run.mjs http://127.0.0.1:18199 after    # 새 컨테이너, 수정 후 이미지
node test/20261125/budget/run.mjs http://127.0.0.1:18199              # 새 컨테이너
node test/20261126/composition/run.mjs http://127.0.0.1:18199
npm run deploy dualcontext                                            # 진행 중인 실행이 없을 때
HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261125/budget/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
LIVE_RUN=<번호> HEADLESS_BROWSER_PLAYWRIGHT_ROOT=<playwright> node test/20261126/composition/browser.mjs http://127.0.0.1:18199 http://127.0.0.1:18081
```

## 재지 않는 것

* 실제 모델의 LLM 라이터 실행(배포 서버의 활성 라이터는 템플릿이다).
* 프로시저 설명 등 틀의 크기가 `frame`(2,000)을 넘는 경우.
