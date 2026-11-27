# API

| Export | 용도 |
| --- | --- |
| `dualcontext_domain` | 공통 진입점(모델 타입). |
| `dualcontext_domain/common` | 런타임 중립: `Researcher`(`defaultProcedureId`: 프로시저 라우팅이 비었을 때 대신 붙는 기본 프로시저 id 또는 null, 선택 필드 `router`: 개별 라우터, null 이면 전역, 선택 필드 `routing`: R4 `ResearcherRoutingProfile`, 선택 필드 `datasetReadiness`), `Procedure`, `RouterConfig`(`RouterStep` 의 R4 옵트인 필드 임베딩 `text` · `examples`, LLM `scope`), `WriterConfig`, `Material`, `Pair`, `AugmentResult`. 데이터셋(`Dataset` · `DatasetBuild` · `DatasetSource` · `DatasetMapping` · `DatasetChunking` · `DatasetEmbedding` · `DatasetResearcherConfig` · `TableResearcherConfig`, 출발값 `datasetChunkingDefaults` · `datasetLimitDefaults` · `maxIndexedDimensions` · `datasetSearchDefaults`), 허깅페이스(`Hf*`), 라우팅 작성 지원(`ResearcherDraft` · `RoutingQuery` · `RoutingCheck` · `RoutingFunnel` · `LintWarning` · `RoutingFinding` · `DataProfile` · `DraftSuggestion` · `ImprovementSuggestion` · `ResearcherOperationalStats`)과 각 관리 API 의 요청 · 응답 타입(`src/common/model/{dataset/api.ts, huggingface/index.ts, authoring/api.ts}`). |
| `dualcontext_domain/server` | 서버 전용: `augmentQuery`, 라우팅 규칙, `writeContext`, `mergeContexts`, `planContext`(+ `PlanPorts`, `PlanOptions`, `PlanProgress`, `ItemBuild`, `Provided`). |
| `dualcontext_domain/front` | 프런트 전용(현재 비어 있음). |

## 계약

| 함수 | 계약 | 위치 |
| --- | --- | --- |
| `routeResearchersByKeyword(query, researchers, topK)` | 사용 가능한 조사원 중 키워드가 질의에 포함된 것을 점수순 상위 K. 맞는 것이 없으면 전체의 앞 K(`keyword-fallback-all`), 없으면 `none`. | `src/server/route` |
| `routeProceduresByKeyword(query, procedures, topK)` | 적용 조건이 맞은 프로시저, 없으면 조건이 빈 프로시저만, 상위 K. | `src/server/route` |
| `topKByEmbedding(queryVector, items, topK)` | 코사인 유사도 상위 K. 차원이 다른 항목은 건너뛴다. | `src/server/route` |
| `parseIdSelection(text, validIds, topK)` | LLM 답에서 후보 id 를 순서대로. 후보 밖 · 중복은 버린다. | `src/server/route` |
| `parseIdArray(text, validIds, topK)` | LLM 답의 **마지막** `[...]` 를 id 배열로 읽는다(앞의 것은 예시나 생각 과정). 배열이 없으면 `null`(해석 실패), `[]` 면 「없음」. | `src/server/route` |
| `selectByEmbedding(ranked, { topK, minScore, margin })` | 임베딩 단계 규칙: 최소 점수 · 최고 점수 대비 마진 · 상위 개수를 차례로 적용. | `src/server/route` |
| `selectForQuery(query, researchers, ports)` | 질의를 나누고(`ports.split`, 없으면 `splitQuery`) 통째 질의와 하위 질문을 각각 라우팅해 합집합을 돌려준다. 증강과 관리자 라우팅 미리보기가 같이 쓴다. | `src/server/augment` |
| `writeContext(query, pairs, provided?, labels?)` | 쌍을 **조사원 기준으로** 묶어 자료(출처 번호 `R<조사원id>-<순번>` · 유사도)를 한 번만 싣고, 그 조사원의 프로시저를 「분석 관점(제안)」으로 나열한다. 「찾지 못한 것」은 실제로 자료가 없거나 수집이 실패한 조사원이 있을 때만 쓴다(거짓 「없음」을 쓰지 않는다)(수집 실패)을 적는다. `provided`(사전 컨텍스트, `Provided[]`)가 있으면 조사원 자료 앞에 「사전 제공된 컨텍스트」 섹션(`describeProvided`, 안쪽 머리글은 낮춘다)을 두고, 없거나 모두 비면 이전과 같은 글이다. | `src/server/write` |
| `isWebSource(researcher)` · `webLast(pairs)` · `webSectionTitle` · `webSectionNote` | 웹 검색 계열(`type: duckduckgo`) 판별과 순서 정렬(큐레이션 쌍 앞, 웹 쌍 뒤)과 웹 섹션의 제목 · 안내 문구. `writeContext` 는 웹 쌍을 큐레이션 조사원 섹션 뒤의 별도 섹션 「웹 검색 결과(검증되지 않은 보조 자료)」에 싣고, 조사원 자료와 어긋나면 조사원 자료를 우선하라고 밝힌다. LLM 라이터(앱)는 같은 문구를 쌍 머리에 붙인다. | `src/server/write` |
| `createSourceLabeler()` → `SourceLabeler` | 출처 번호표. 같은 조사원의 같은 자료(제목 + 본문)는 같은 번호, 다른 자료는 다른 번호. `writeContext` 의 `labels` 로 여러 호출이 하나를 함께 써야 합친 글에서 번호가 겹치지 않는다(주지 않으면 호출마다 1부터). 앱은 실행마다 하나를 만든다. | `src/server/write/labels` |
| `mergeContexts(query, parts)` | 쌍별로 만든 조각을 이어 붙인다. 조각 사이 모순은 풀지 않는다. | `src/server/write` |
| `planContext(query, { config, ports, now?, onProgress? })` | 질의 → 컨텍스트 아이템 DAG → 종단점부터 웨이브 build → top 아이템 `## 이름` 섹션 조립. `reevaluate` 모드는 답변 평가 · 보강 루프. `{ context, trace: PlanTrace }`. `classic` 은 던진다. 상세는 [plan.md](plan.md). | `src/server/plan` |
| `quotableText(context)` | 컨텍스트 글에서 근거로 인용할 수 있는 범위(머리글 · 질의 줄 · 안내 · 「찾지 못한 것」 · 분석 관점 · 절단 표지 제외). 빈틈 판정이 쓴다. | `src/server/write` |
| `augmentQuery(query, ports, provided?, { search? })` 의 `search` | 있으면 분할 · 조사원 선택 · 수집만 이 문장으로 한다. 프로시저 선택 · 라이터는 `query`. | `src/server/augment` |
| `augmentQuery(query, ports, provided?)` | 조사원 선택 → 수집 → 프로시저 선택 → 라이터. `writer.mode` 가 `batch` 면 1회, `per_pair` 면 쌍 수만큼 호출. 결과에 라우팅 방법과 호출 수가 들어 있다. `provided`(계획기의 사전 컨텍스트)는 **라이터에만** `write(query, pairs, provided)` 세 번째 인자로 간다(쌍별이면 호출마다). 라우팅 · 수집은 질의로만 한다. 비었으면 세 번째 인자 없이 부른다(classic 과 같은 호출). 쓸 자료가 없어도 내용 있는 `provided` 가 있으면 라이터를 부른다(batch: 쌍 전체로 1회, per_pair: 빈 쌍 배열로 1회 — `writeContext` 는 사전 컨텍스트 섹션만 낸다). `provided` 가 없거나 모두 비면 기존처럼 라이터 없이 `context` 는 빈 문자열. | `src/server/augment` |

## splitQuery

`splitQuery(query, { minChars?, maxParts? }): string[]` — 복합 질의를 하위 질문으로 나눈다(문장 끝, 요청·의문 어미 뒤 쉼표). 12자 미만 조각은 이웃에 붙고 최대 4개이며, 나눌 곳이 없으면 질의 하나만 돌려준다. `augmentQuery` 는 통째 질의와 하위 질문마다 `selectResearchers(query, candidates, { part: true })` 를 불러 합집합을 고른다(하위 질문 호출의 `part` 는 한 분야만 고르라는 뜻).

`parseSplitAnswer(text, maxParts): string[] | null` — LLM 이 답한 하위 질문 JSON 배열(마지막 `[...]`)을 읽는다. 읽을 수 없으면 `null`, 상한을 넘으면 뒤쪽을 합친다.

`Material.match: "identifier"` 는 질의 속 표기와 문자열로 일치해 가져온 자료를 뜻하며, 라이터는 유사도 대신 「질의에 적힌 표기와 일치」를 적는다.

## 컨텍스트 예산과 맞추기

계약(`common`): `ContextSize` · `contextSizes` · `sizeTokens`(small 1,500 · medium 4,000 · large 12,000) · `BudgetLimits` · `NodeCap` · `FitReport`(`FitKind` · `FitMethod`) · `RunBudgetRecord` · `defaultContextTokens`(150,000) · `minContextTokens` · `maxContextTokens`.

| 이름 | 하는 일 | 폴더 |
| --- | --- | --- |
| `budgetLimits(창)` | 노드의 라이터 창을 틀 · 출력 여유(33%, 추론 포함) · 입력 예산으로 나누고 노드 출력 상한과 입력 한도를 정한다. 0 이하면 `null`(예산 안 씀). | `src/server/budget` |
| `inputShare(limits, dependencies)` | 입력 예산 / (1 + 의존 수): 조사원 결과와 의존 글 하나가 각각 받는 토큰(바닥 300). | `src/server/budget` |
| `compositionOf(inputs, nodeKey?)` · `parseRunIds` · `scopeOf` · `nodeKindOf` | 토큰 구성(범위 · 공정 · 노드 비중, 라우터 · 자료 · 맞춤의 효과)과 실행 번호 파싱. | `src/common/model/composition` |
| `planCaps(items, limits, pendingTops?, output?)` | 의존 그래프의 노드마다 출력 상한(`cap`)과 의존 글 하나의 몫(`share`)을 정한다. 상한 = min(`node`, 최상위 몫, 모든 부모의 몫), 바닥 `minCap`(300). `output`(호출자가 고른 최종 크기, 토큰)가 있으면 최상위 몫 = min(output, root) / 최상위 수 - `headingReserve`. `planContext` 의 `output` 옵션이 전한다. | `src/server/budget` |
| `fitText(request, { count, compress? })` | 글을 토큰 상한에 맞춘다: 그대로 → 중복 · 틀 제거(`reduce` 가 있으면 먼저) → 모델 축약(최대 2번, 상한 · 질의 표기 80% · 새 수 없음을 코드로 대조) → 단락 덜어내기. 결과는 항상 상한 안이고 방법 · 지킨 표기 수 · 새 수치 수 · 실패 이유를 돌려준다. 순수 함수이고 모델 · 토크나이저는 포트로 받는다. 라이터 실패 표지 줄은 덜어내지 않고 한 줄로 맨 앞에 남긴다. | `src/server/fit` |
| `writerFailureNotice(reason)` · `writerFailureMark` | 모델 라이터가 실패해 기본 조립으로 대체했음을 알리는 한 줄과 그 시작 글. 앱의 라이터가 만들고 `fitText` · `quotableText` 가 알아본다. | `src/server/write/failure` |
| `cutToFit(text, cap, query, count)` | 원문의 부분집합으로 상한에 맞춘다(질의에 닿는 단락 우선, 머리글 동반, 원래 순서, 생략 표지). | `src/server/fit/cut` |
| `trimMaterials(pairs, cap, count)` | 조사원마다의 출력을 몫(cap / 조사원 수)에 맞춰 뒤에서 자른다. 남는 몫은 넘기지 않는다. 몫 · 자른 조사원(이전 · 이후 토큰)을 함께 돌려준다. | `src/server/fit/materials` |
| `keysOf` · `sourceKeys` | 지켜야 할 표기(출처 번호 · 수치 · 식별자)와 그중 질의에 닿는 것. | `src/server/fit/keys` |

## 토큰 사용량(`common`)

`RunUsage` · `UsageEntry` · `TokenTally` · `CallTokens` · `TextSize` · `MaterialUsage` · `RunTokenSummary`, `UsageRequest` · `ModelTally`, 순수 함수 `sumTally` · `addTally` · `groupUsage` · `splitUsage`. 값의 뜻은 `apps/dualcontext/docs/token-usage.md`.
