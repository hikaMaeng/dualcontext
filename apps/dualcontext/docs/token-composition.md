# 토큰 구성(비중)

어느 공정 · 노드 · 라우터가 전체 토큰의 얼마를 쓰는지 보여, 줄일 곳을 고르게 한다. 세는 법은 [token-usage](token-usage.md).

## 계산(`compositionOf`, 도메인 `common/model/composition`)

* 범위(`scopeOf`): **generation**(컨텍스트 생성, MCP 호출에도 있다) · **compare**(노드 `answer:before` · `answer:after`: 시험 실행의 비교 답변) · **record**(단계 `run-search`). 재평가 라운드의 답변 `answer:<n>` 은 생성이다.
* **비중의 분모 = generation 범위의 채팅 입력 + 출력.** 비교 답변 · 임베딩은 범위별 합계에만 나온다. 추론은 출력에 포함된 값이다.
* 줄: 공정별, 노드별(한 실행은 그래프 노드, 여러 실행은 `nodeKindOf` 의 종류), 노드 × 공정.
* 효과(토큰 옆에 놓는 「무엇을 냈는가」)
  * 라우터: 갈래(그룹, 개별 라우터는 조사원)마다 채팅 토큰 · 호출과 판정 수 · 본 후보 수 · 고른 수 · 빈 판정(하나도 고르지 않음). 기록은 `usage.routes`(`RouteUsage`), 토큰은 `entries[].router`. 질의 임베딩은 갈래가 함께 쓰므로 갈래에 붙이지 않는다.
  * 조사원 자료: 모은 건수 · 토큰(`usage.materials`).
  * 크기 맞춤: 종류별 건수와 이전 · 이후 토큰(`budget.fits`). 들인 토큰은 공정 `fit`.
* 이 기록 전의 실행에는 `routes` · `router` 가 없어 라우터 표가 비어 있다.

## 화면

* 실행 상세 요약의 「토큰 구성(비중)」(펼치면 계산).
* `#runs/composition/<A>/<B>`(실행 로그 목록의 「토큰 구성 합산·비교」): 실행 번호 `350-354, 360` 꼴. A 만 주면 합산, B 를 주면 **실행 하나당** 값과 비중을 나란히 놓고 차이(B − A)를 낸다.

## API

`GET /api/admin/runs/composition?a=…&b=…` → `CompositionReport` `{ a: { composition, runs[], missing[] }, b }`. 번호는 한쪽 200개까지(`maxCompositionRuns`), 형식이 틀리면 400. `missing` = 없거나 토큰 장부가 없는 번호.

## 한계

* 비중은 토큰의 비중이지 비용(단가) · 시간의 비중이 아니다.
* 합산 · 비교는 고른 실행의 질의와 설정이 같은지 확인하지 않는다. 같은 질의를 설정만 바꿔 돌린 실행끼리 비교해야 뜻이 있다.
* 컨텍스트의 **품질**은 여기서 재지 않는다. 토큰이 줄었다는 것이 더 나아졌다는 뜻이 아니다.
