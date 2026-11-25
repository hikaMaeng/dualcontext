# 시험 계획: 빈틈 조사 절차(2026-11-25)

기준: `apps/dualcontext/docs/gap-design.md` 의 「수용 기준」 1~8. 대상: 배포 서버 `http://127.0.0.1:18081`.

| 수용 기준 | 수단 |
| --- | --- |
| 1 잎은 점검 없이 조사 | 도메인 `plan/assess/index.test.ts`, 실서버 실행의 `no-needs` 아이템에 `assessCalls` 0 |
| 2 다 확인되면 조사 없이 작성, 쌍 0 | 도메인 시험, 실서버 `synthesized` 아이템(나오면) |
| 3 빈틈이면 검색 문장에 덧붙여 조사 | 도메인 · 앱 `plan/ports` 시험, 실서버 `gaps` 아이템 |
| 4 사전 아이템이 비면 점검 없이 조사 | 도메인 시험 |
| 5 실패는 조사로, 취소는 다음 호출 없음 | 도메인 시험 |
| 6 `off` · `shadow` 는 이전 경로 | 도메인 시험. `augmentQuery` search 분리 시험 |
| 7 재평가가 생략 아이템을 다시 조사 | 도메인 시험 |
| 8 실행 로그에서 판정 확인 | 배포본 헤드리스 브라우저 |

## 절차

```sh
npm run build && npm test && (cd apps/dualcontext && npm run lint)
npm run deploy dualcontext
node test/20261125/gap-run.mjs compare on "<비교 질의>"
node test/20261125/gap-run.mjs legal on "<절차 질의>"
node .codex/skills/headless-browser-test/scripts/run-headless-browser-test.mjs --url http://127.0.0.1:18081 --spec test/20261125/scenario-gap.json
```

## 재지 않는 것

생략 판정의 정확도(빠뜨린 사실), 답변 품질, 비용 절감량. 실행 두 건은 동작 확인이다.
