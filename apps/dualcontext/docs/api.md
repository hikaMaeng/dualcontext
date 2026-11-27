# API

## MCP (stdio)

> 처음 쓰는 세션용 요약은 `mcp-guide.md`, 설계 배경은 `mcp-design.md`.

| 도구 | 인자 | 응답 |
| --- | --- | --- |
| `augment_context` | `query: string`(비어 있지 않음), `effort?: "light" \| "middle" \| "high" \| "xhigh"`(기본 `light`) | 텍스트 하나: 고정 머리 + 컨텍스트. 오류는 `isError` 와 한 줄 |

도구는 이것 하나뿐이고 입력은 이 둘뿐이다(리플렉션 횟수 · 한도를 직접 지정하는 인자는 없다). **`effort` 가 이번 호출의 모드를 정한다**(저장된 계획 설정의 `mode` 는 MCP 호출에 적용되지 않는다):

| effort | 질의 분해 | 평가 · 보강 | 엔진 |
| --- | --- | --- | --- |
| `light` | 안 함 | 안 함 | classic(기존 경로) |
| `middle` | 함 | 안 함 | decompose |
| `high` | 함 | 리플렉션(답변 · 평가) 최대 2번 | reevaluate, `maxRounds = 1` |
| `xhigh` | 함 | 리플렉션 최대 4번 | reevaluate, `maxRounds = 3` |

**장기 실행 경고**: `middle` 이상은 분~시간 단위다(실측은 `mcp-design.md` · `tests/reports/mcp-run-log/`). 클라이언트 요청 제한(SDK 기본 60초)을 넘겨 클라이언트가 **취소 알림을 보내거나 연결을 끊으면 서버가 그 실행을 취소한다**(큐에서 빠지고 나간 요청은 끊긴다. 취소 알림 없이 포기하는 클라이언트는 서버가 알 수 없다: 선택 시한 `DUALCONTEXT_BUDGET_<EFFORT>_S` 가 안전장치). 서버는 진행 토큰이 있는 호출에 `notifications/progress`(단조 증가)를 보내고, 클라이언트가 `onprogress` + `resetTimeoutOnProgress` 를 쓸 때만 시간 제한이 연장된다. 도구 설명문(`description`, `effort` 설명)에 같은 경고가 들어 있다.

리플렉션 최대 횟수는 `maxRounds + 1` 이다(`reevaluateLoop`). 단계 수 · 아이템 수 · 통과 점수 같은 나머지 한도는 저장된 「계획 설정」 값이다.

응답 형식:

```
[dualcontext] effort=high coverage=ok sources=3 reflections=2 elapsed=94s context_tokens=1820 input_tokens=45210 output_tokens=9130 embedding_tokens=640
next: -
missing: <부족한 컨텍스트 이름 - 설명>      (coverage=partial 일 때만, 여러 줄)
---
<컨텍스트 본문>
```

| 필드 | 뜻 |
| --- | --- |
| `coverage` | `none`: 마땅한 조사원이 없어 컨텍스트가 비었다(본문 자리에 재시도 금지 안내). `partial`: `high`·`xhigh` 에서 평가가 통과하지 못한 채 멈췄다(상한 · 평가 실패 포함, 충분함을 확인하지 못함). `ok`: 그 외. `light`·`middle` 은 평가가 없어 `ok`/`none` 만 낸다 |
| `sources` | 본문에 실린 조사원 수(이름 중복 제거) |
| `reflections` | 수행한 답변 · 평가 횟수(`high`·`xhigh` 만) |
| `next` | `high` 가 `partial` 이면 `effort=xhigh`, 그 외 항상 `-` |
| `missing:` | 마지막 평가가 요구한 부족 컨텍스트의 이름 · 설명만. 평가 점수 · 이유 · 서버가 만든 답변은 **싣지 않는다** |

오류(`isError: true`): `error: <원인>. next: effort=light, or answer without context.` 계획 모드에서 질의 분석(analyze)이 실패하면 빈 결과로 숨기지 않고 이 오류가 된다. 호출은 실행 로그에 출처 `mcp` · 고른 `effort` 로 남는다(`GET /api/admin/runs` 의 `source` · `effort`). 설계 배경과 도구 설명문 원칙: `mcp-design.md`, 붙는 방법과 단계 고르는 법: `mcp-guide.md` · `usage.md`.

## HTTP

| 경로 | 응답 |
| --- | --- |
| `GET /health`, `GET /api/health` | DB 왕복이 되면 `200 { status:"ok", service, database:"ok" }`, 안 되면 `503` |
| `GET /api/admin/status` | PostgreSQL · pgvector · textsearch_ko 버전, 한국어 설정 유무, 분석 예시 + 실행 계측: `queues.{chat,embed}`(`workers` 소비자 수 · `inFlight` · `maxInFlight` · `queued` 대기 · `delayed` 재시도 대기 · `dispatched` 발행 · `retried` 재시도 · `cancelled`), `collect.{web,store,crawl,codebase}`(조사원 수집 큐, 같은 지표, 큐가 없는 시험 구성이면 `null`), `activeRuns`(진행 중 실행 수), `eventLoop`(`p50` · `p99` · `max` ms · `samples`, **읽으면 비워진다**) |
| `GET/POST /api/admin/researchers`, `PUT/DELETE /api/admin/researchers/:id` | 조사원. 본문 `{ name, description, keywords, enabled, type, config, procedureIds, defaultProcedureId?, groupId?, router? }`. `groupId`(소속 **조사원 그룹** id, 아래 「조사원 그룹」)는 생략하면 생성은 기본 그룹(1), **`PUT` 은 기존 소속을 유지**한다(없는 그룹이면 `500`: 외래 키). 응답과 목록에도 `groupId` 가 담긴다. `defaultProcedureId`(정수 또는 `null`. 생략하면 생성은 `null`, **`PUT` 은 기존 값을 유지**하되 새 `procedureIds` 에서 빠졌으면 `null`; 명시한 `null` 은 해제)는 **기본 프로시저**로, 프로시저 라우팅이 하나도 고르지 못했을 때 대신 붙는다(폴백, `internals.md`). **`procedureIds` 안의 id 여야 한다**: 아니면 `400 { error }`(연결을 해제하면서 그것을 기본으로 남기는 요청도 같다. 자동으로 해제하지 않으니 호출자가 `null` 로 바꾸거나 연결을 유지한다). 응답과 목록(`GET`)에도 `defaultProcedureId` 가 담긴다. 프로시저를 삭제하면 DB 가 `null` 로 되돌린다. `router` 는 **개별 라우터**(`{ steps[] }`, 라우터 인스턴스의 `stage` 와 같은 모양, 1~6단계)이고 `null`(기본)이면 소속 그룹의 라우터가 고른다. 응답에도 `router` 가 담긴다 |
| `GET/POST/DELETE /api/admin/researchers/:id/crawl` | 크롤러 조사원 전용(다른 타입이면 `404`). `GET`: 캐시 상태 `{ status(idle/running/ok/error), running, pages, chunks, finishedAt, error }`. `POST`: 지금 백그라운드로 크롤을 시작하고 `202`(이미 돌고 있으면 그 크롤에 합류). `DELETE`: 크롤한 페이지·조각과 상태를 지운다(크롤 중이면 `409`) |
| `GET/POST /api/admin/procedures`, `PUT/DELETE /api/admin/procedures/:id` | 프로시저 |
| `GET/PUT /api/admin/router` | 라우터 설정(질의 분해 + 단계별 라우팅 단계 파이프라인). `PUT` 본문은 아래 형태 그대로이며 zod 로 검증한다 |
| `GET /api/admin/router/defaults` | 기본 설정과 기본 프롬프트(`{ config, prompts: { researcher, procedure, split, individual } }`). 화면이 새 LLM 단계를 채울 때 쓴다 |
| `POST /api/admin/router/preview` | `{ query, config?, procedures? }`. 질의 하나의 라우팅만 돌린다(수집 · 라이터 없음). `config` 를 주면 **저장하지 않은 그 설정으로** 돌린다(저장된 설정은 그대로). `procedures: false` 면 2단계를 돌리지 않는다. 응답: `parts`(하위 질문), `selected`, `asked[]`(통째 질의와 하위 질문별 `selected · mode · steps[] · individual[]`; `individual` 은 개별 라우터를 가진 조사원마다 `{ researcher, selected, mode, steps[] }`), `scores`, `procedures[]`, `ms`, `usage`(이 미리보기의 토큰 장부 `RunUsage`, 저장하지 않는다) |
| `GET/POST /api/admin/writers`, `PUT/DELETE /api/admin/writers/:id`, `POST /api/admin/writers/:id/activate` | 라이터 |
| `GET/PUT /api/admin/ai-server` | AI 서버 설정. 응답에 API 키는 없고 `hasApiKey` 만 있다. `chat.contextTokens` 는 채팅 모델의 컨텍스트 창(토큰, 0 = 모름 · 그 밖에는 4,000~4,000,000, PUT 에서 빼면 유지, 기본 150,000). 예산 · 호출 전 검사의 기준이다([context-budget](context-budget.md)) |
| `GET /api/admin/ai-server/models?kind=embedding\|chat` | 저장된 설정으로 서버의 모델 목록을 불러온다(연결 시험 겸용). 실패 시 `502` |
| `GET/PUT /api/admin/plan/config` | 컨텍스트 계획 설정(아래 「계획 설정」). `PUT` 은 설정 **전체**를 받고 zod 로 검증한다(실패 `400 { error }`, 저장하지 않음). 응답은 저장 뒤 다시 읽은 설정 |
| `GET /api/admin/plan/defaults` | `{ config: 기본 설정(mode classic), prompts: { analyze, prerequisites, dedupe, evaluate, assess, synthesize } }`. 화면의 「기본값으로」 용 |
| `POST /api/admin/augment` | `{ query, writerId?, mode?, plan?, size? }`. `size`(`small` · `medium` · `large`)를 주면 최종 컨텍스트를 그 크기로 줄인다(없으면 줄이지 않는다). `mode`(`classic` · `decompose` · `reevaluate`)와 `plan`(숫자 한도와 `gapCheck` 만의 부분 설정: `{ gapCheck?, maxLevels?, maxNeedsPerItem?, maxItems?, maxProvidedChars?, reevaluate?: { maxRounds?, passScore?, maxMissing?, maxNewItems? } }`, 범위는 「계획 설정」과 같고 모르는 키 · 프롬프트 · `dedupe` 는 `400`)은 **이번 실행에만** 저장 설정 위에 얹는다(저장 설정은 그대로). 없으면 저장된 설정의 모드다. **비동기**: 실행 기록(`running`)을 만들고 즉시 `202 { runId, status }` 를 돌려준다. 작업은 서버에서 이어지며 단계(`augment` → `answering` → `done`)마다 기록을 갱신한다. 진행은 `GET /runs/:id`(폴링) 또는 `GET /runs/:id/events`(SSE)로 본다. `?wait=1` 이면 끝까지 기다려 `{ context, routing, researcherRouting, pairs, writer, plan, answers, runId }`(`plan` 은 classic 이면 `null`)를 돌려준다(스크립트 호환용, 증강 단계가 실패하면 `502 { error, runId }`). 증강 경로는 MCP 도구와 같고, 이어서 LLM 으로 **최종 답변 두 개**를 만든다: `answers.before`(질의만), `answers.after`(질의 + 컨텍스트). 컨텍스트가 비면 `answers.after = { skipped: true }`. reevaluate 에서 마지막 라운드 답변이 최종 컨텍스트로 만든 것이면 모델을 다시 부르지 않고 그 답을 `answers.after` 로 쓰고 `fromPlan: true` 를 붙인다 |
| `GET /api/admin/runs` | 실행 로그 목록(시험 실행 + MCP 호출)(쪽 단위, 응답은 도메인 타입 `RunListPage`). 쿼리: `page`(1부터, 기본 1), `pageSize`(기본 20, 최대 100), `researcher` · `procedure`(반복 가능, **종류 안에서는 OR**: 주어진 이름 중 하나라도 선택된 실행이면 통과, 두 종류 사이와 `q` 와는 AND), `q`(검색어, 앞뒤 공백 제거, 최대 500자), `mode`(`keyword`(기본) · `semantic`). 잘못된 값은 `400 { error }`. 응답 `{ items, total, page, pageSize }`: `items[]` 는 `id, createdAt, query(전체, 자르지 않음), status, durationMs, source(`test` · `mcp`: 시험 실행 · MCP 도구 호출), effort(MCP 호출이 고른 단계, 아니면 null), researchers[], procedures[]` 와 `q` 가 있을 때만 `match { by, score }`. `researchers`/`procedures` 는 기록의 `pairs` 에서 뽑은 이름(중복 제거, 선택 순서 유지, procedure `null` 제외). 정렬은 최신순(`id` 내림차순), 단 `mode=semantic` 이고 `q` 가 있으면 유사도 내림차순. `keyword` 는 질의 + 최종 출력(`answers.before/after.text`) + `context` 에 대한 한국어 형태소 전문 검색(어절은 AND)이고 `match.score` 는 `ts_rank`. `semantic` 은 `q` 를 임베딩해 질의 임베딩과의 코사인 유사도로 거르고(최소 `0.8`, `list/semantic/index.ts`) 순위를 매기며 `match.score` 는 코사인 유사도다. 임베딩 서버가 안 되거나 모델이 비어 있으면 빈 결과가 아니라 `503 { error }`. 임베딩이 아직 없는 옛 실행은 `semantic` 결과에서 빠진다(시작 시 · 검색 때 뒤에서 채운다. `internals.md`). 예: `/api/admin/runs?page=1&pageSize=20&researcher=코드&researcher=문서&procedure=P&q=얕은 클론` |
| `GET /api/admin/runs/composition` | `?a=350-354,360&b=…` 여러 실행의 토큰 구성(`CompositionReport`). `a` 필수, 한쪽 200개까지, 형식이 틀리면 400([token-composition](token-composition.md)) |
| `GET /api/admin/runs/filters` | 목록 필터에 쓸 이름 `{ researchers[], procedures[] }`(타입 `RunFilterOptions`). 실행 기록에 실제로 나온 이름만, 가나다순(코드포인트 순) |
| `GET /api/admin/runs/:id` | 로그 상세(폴링용): 위 필드(`source` 포함) + `status(running/ok/error), stage, error, routing(후보별 라우팅 점수), settings(실행 당시 설정 스냅샷, 답변 프롬프트 포함, `settings.plan` = 이번 실행에 쓴 계획 설정 전체(모드 · override 적용 후, 프롬프트 포함)), pairs(자료 포함), context, answers, plan, planProgress`. `plan` 은 최상위 필드로 `PlanTrace`(도메인 `common/model/plan`) 그대로이며 classic 실행 · 옛 실행은 `null`, 계획 실행은 진행 중에도 부분 trace(`stop` 이 `null`, 그 시점까지의 `items` · `levels` · `waves` · `rounds` · `steps`)로 채워지고 증강 단계가 끝나면 최종 trace(`stop` 있음)로 바뀐다(`PlanTrace.steps` 가 없는 옛 실행도 있다). `planProgress` 는 진행 중 계획 단계 `{ stage(analyze/dependencies/build/answer/evaluate/reinforce/done), detail?, at }` 또는 `null`(SSE 로도 갱신된다). 계획 실행의 `researcherRouting` 은 `"plan"`, `routing` 은 `{ researchers: [], procedures: [] }`, `pairs` 는 모든 아이템(사전 아이템 포함)의 쌍을 아이템 순서로 평탄화한 것이고 쌍마다 `item`(아이템 이름)이 붙는다(만들지 못한 아이템의 쌍은 `materials: []`). `writer.calls` 는 아이템 수. 진행 중이면 아직 채워지지 않은 필드가 비어 있다(답변은 끝나는 대로 하나씩 채워진다) | 실행 상세에는 `nodes: string[]`(그 실행에 저장된 노드 키, 정렬, 없으면 `[]`)가 있어 SSE 로도 노드가 생기는 것을 알 수 있다(상세 내용은 위 노드 엔드포인트로 따로 읽는다).
| `GET /api/admin/runs/:id/events` | SSE. 접속 즉시 현재 상태를 보내고, 상태가 바뀔 때마다 상세 행 전체를 `data:` 로 보낸 뒤 실행이 끝나면 스트림을 닫는다. 변화는 서버의 `bus` 로 오며 DB 를 주기적으로 읽지 않는다(갱신은 500ms 로 합치고 종료는 즉시). 종료 기록을 DB 에 확정하지 못한 실행은 메모리 종료 스냅샷(`persisted:false`)으로 닫는다. 느린 소비자는 쓰기 역압을 기다리며 최신 상태만 남긴다. 15초마다 `: keep-alive` 를 보낸다 |
| `GET /api/admin/runs/:id/nodes/:key` | 실행 그래프 노드 하나의 상세(`RunNodeDetail`, 도메인 `common/model/run-node`): 모델 호출 `calls[]`(실제로 보낸 프롬프트 · 응답 · 오류 · 소요 · 시각, 글은 6만 자에서 잘리고 `truncated`), item 노드는 `prerequisitesCalls[]` · `provided[]`(건네받은 사전 컨텍스트: 원문 길이 · 라이터에 보낸 길이 · 보낸 글) · `augment`(라우팅 기록 · 자료 포함 쌍 · 컨텍스트 · 라이터), 실패하면 `error`. `:key` 는 URL 인코딩(`item%3Ai3`). 키 규칙: `classic` · `analyze` · `item:<PlanItem.id>` · `dedupe:<round>:<level\|seed>` · `answer:before` · `answer:after` · `answer:<round>` · `evaluate:<round>`. 아직 만들어지지 않았으면 404, 키 모양이 틀리면(영숫자 · `:_.-` 64자 밖) 400. 실행 상세의 `nodes` 가 있는 키 목록이다. |
| `POST /api/admin/runs/:id/cancel` | 진행 중인 실행을 취소한다(담긴 요청은 큐에서 빠지고 나간 요청은 끊긴다). `202 { runId, status: "cancelling" }`, 진행 중이 아니거나 모르는 실행이면 `404`, 잘못된 id 는 `400`. 취소된 실행은 `status=error`, `error=취소됨(cancelled)` 로 닫힌다 |
| `DELETE /api/admin/runs/:id` | 로그 한 건 삭제. 실행 중이면 `409` |
| `GET /*` | 빌드된 프런트(SPA 폴백) |

요청 본문 검증은 zod 로 하고, 실패하면 `400`.

## 데이터셋 · 허깅페이스 · 라우팅 작성 지원

설계: [dataset-design](dataset-design.md), [routing-authoring-design](routing-authoring-design.md). 요청 · 응답 타입은 도메인 패키지가 정본이다: `packages/dualcontext_domain/src/common/model/{dataset/api.ts, huggingface/index.ts, authoring/api.ts}`. 경로는 모두 `/api/admin` 아래이며, 2026-11-27 기준 아래 경로는 **골격(501)** 으로 마운트돼 있고 담당 폴더가 채운다.

| 경로 | 라우터(서버 폴더) | 계약 타입 |
| --- | --- | --- |
| `GET/PUT /settings/huggingface`, `POST /settings/huggingface/verify` | `admin/huggingface` | `HfSettingsView` · `HfSettingsInput` · `HfVerifyResult`. 토큰 값은 어떤 응답에도 없다 |
| `GET /hf/search`, `GET /hf/splits`, `GET /hf/preview` | `admin/huggingface` | `HfSearchResponse` · `HfSplitsResponse` · `HfPreviewResponse` |
| `PUT /dataset-uploads?name=&uploadId=` | `admin/dataset-sources/uploads` | 원시 본문(`express.json` 앞에 마운트). `DatasetUploadResponse` |
| `GET /dataset-folders?path=`, `GET /dataset-tables` | `admin/dataset-sources` | `DatasetFolderListing` · `DatasetTableInfo[]` |
| `POST /datasets/preview` | `admin/dataset-sources` | `DatasetPreviewRequest` → `DatasetPreviewResponse` |
| `GET/POST /datasets`, `GET/PUT/DELETE /datasets/:id`, `POST /datasets/probe` | `admin/datasets` | `DatasetInput` · `Dataset` · `DatasetInUseError`(409) · `DatasetProbeRequest/Response` |
| `GET/POST /datasets/:id/builds`, `GET /datasets/:id/builds/:buildId`, `POST …/cancel` | `admin/datasets` | `DatasetBuildRequest` · `DatasetBuild` |
| `POST /datasets/:id/search` | `admin/datasets` | `DatasetSearchRequest` → `DatasetSearchResponse` |
| `POST /authoring/lint`, `POST /authoring/embedding-check` | `admin/authoring` | `LintRequest/Response` · `EmbeddingCheckRequest/Response` |
| `POST /authoring/checks/estimate`, `POST/GET /authoring/checks`, `GET /authoring/checks/:id`, `POST …/cancel`, `POST …/rerun` | `admin/authoring` | `RoutingCheckRequest` · `RoutingCheckEstimate` · `RoutingCheck` |
| `GET/POST /routing-queries`, `PUT/DELETE /routing-queries/:id`, `GET /routing-queries/candidates`, `POST /routing-queries/import`, `POST /routing-queries/from-run` | `admin/authoring` | `RoutingQuery*` · `RunLabelRequest` |
| `GET/POST /routing-findings`, `PUT/DELETE /routing-findings/:id` | `admin/authoring` | `RoutingFinding*` |
| `POST /router/preview` 의 `draft` 확장 | `admin/router` | `RouterPreviewDraftRequest/Response` |
| `POST /authoring/profile`, `POST /authoring/neighbors`, `POST /authoring/suggest`, `POST /authoring/queries/generate`, `GET /authoring/stats` | `admin/authoring-assist` | `ProfileRequest/Response` · `NeighborsRequest/Response` · `SuggestRequest/Response` · `GenerateQueriesRequest/Response` · `OperationalStatsResponse` |

조사원 본문(`/researchers`)의 추가: `routing`(R4 `ResearcherRoutingProfile`, 생략하면 `PUT` 이 기존 값 유지)과 벡터 데이터 `config` 의 두 모양 — `{ datasetId, topK, perDoc?, minScore?, identifierSearch? }`(데이터셋) 또는 아래 「조사원 `config`」의 테이블 방식(호환).

## 토큰 사용량

실행 상세(`GET /runs/:id` · SSE)의 `usage`(`RunUsage` 또는 `null`), 실행 목록 항목의 `tokens`(`{ context, models: [{ kind, server, model, input, output, calls, measured }] }`, 계측 전 실행에는 없다), 노드 상세 호출의 `tokens` · `server` · `model`. 뜻은 [token-usage](token-usage.md). `usage.routes`(라우터 판정)와 항목의 `router` 는 [token-composition](token-composition.md).

## MCP 응답

마땅한 조사원이 없으면(선택 0개, 또는 조사원은 골랐지만 자료가 하나도 모이지 않음) **컨텍스트를 공급하지 않는다**: `augment_context` 는 `coverage=none` 머리와 재시도 금지 안내를 돌려준다(본문 없음). 호출한 쪽은 자기 지식으로 답한다.

## 계획 설정(`/plan`)

문서 하나(`plan_config.config` jsonb, 타입 `ContextPlanConfig`). 기본값은 `src/server/plan/config/index.ts#defaultPlanConfig`.

| 필드 | 기본 | 범위 | 뜻 |
| --- | --- | --- | --- |
| `mode` | `classic` | `classic` · `decompose` · `reevaluate` | 경로. classic = 기존 그대로, decompose = 아이템 분해 · 의존성까지, reevaluate = 답변 평가 · 보강 루프 추가 |
| `maxLevels` | 3 | 1~6 | 아이템 단계 수(1 이면 의존성 분석 없음) |
| `maxNeedsPerItem` | 4 | 1~8 | 아이템 하나가 낼 수 있는 사전 아이템 수 |
| `maxItems` | 16 | 1~40 | 아이템 전체 수(보강 포함) |
| `maxProvidedChars` | 3000 | 500~20000 | 사전 컨텍스트 하나를 의존하는 아이템의 라이터에 넘길 때의 최대 글자(넘으면 앞부분 + 「…(이하 N자 생략)」). 넘기기 전에 그 안의 「사전 제공된 컨텍스트」 섹션(중첩)은 뺀다. 이 필드가 없던 때 저장된 행은 읽을 때 3000 이 채워진다. `PUT` 에는 필수 |
| `dedupe` | `llm` | `name` · `llm` | 중복 정리. llm 이 실패하면 name |
| `reevaluate.maxRounds` | 2 | 0~5 | 최초 답변 뒤 보강 라운드 수 |
| `reevaluate.passScore` | 80 | 0~100 | 통과 점수(이상) |
| `reevaluate.maxMissing` | 0 | 0~40 | 통과로 인정하는 부족 항목 수(이하) |
| `reevaluate.maxNewItems` | 4 | 1~8 | 한 라운드 보강 아이템 수 |
| `gapCheck` | [빈틈 조사 절차](gap-design.md) | `on`(기본) · `shadow` · `off`. 빠지면 `on` | 계획 모드에서만 쓴다 |
| `prompts.assess` · `synthesize` | `plan/prompts` | 비어 있지 않음, 2만 자 이하. 빠지면 기본값 | 자리표시자 `{{query}} {{item}} {{provided}}` |
| `prompts.analyze` · `prerequisites` · `dedupe` · `evaluate` | `plan/prompts` | 비어 있지 않음, 2만 자 이하 | 모델이 JSON 만 내도록 스키마를 적은 프롬프트. 자리표시자: analyze `{{query}} {{max}}`, prerequisites `{{query}} {{item}} {{known}} {{max}}`, dedupe `{{query}} {{candidates}} {{existing}}`, evaluate `{{query}} {{context}} {{answer}} {{max}}` |

아이템 하나는 기존 경로(라우팅 · 수집 · 프로시저 · 라이터)로 질의 `이름: 설명` 을 증강하고, 사전 아이템 컨텍스트를 라이터에 함께 준다. 응답 해석 규칙은 `plan/parse`(코드펜스 · 잡설 허용, 파서마다 기대 모양의 첫 JSON 후보, 아이템 목록은 잘못된 항목 버림, 평가는 `score` 숫자와 `missing` 배열(빈 배열 가능)이 필수이고 항목이 하나라도 틀리면 실패, 이름 80 · 설명 600 · 이유 400자 상한, 부족 항목 보존 100개, 점수 0~100 정수 클램프). 바깥 텍스트는 `<<<이름 … 이름>>>` 구분자 안에 들어가며 값 속 `<<<`/`>>>` 는 `‹‹‹`/`›››` 로 바뀐다. 시작 시 저장된 프롬프트가 옛 기본값과 글자까지 같으면 새 기본값으로 바뀐다(고친 프롬프트는 유지).

## 라우터 인스턴스와 조사원 그룹(`/routers`, `/researcher-groups`)

조사원 선택 라우터는 전역 설정이 아니라 **조사원 · 라이터처럼 여러 개를 만드는 인스턴스**다. 조사원은 정확히 한 **그룹**에 속하고, 라우터는 **그룹에 할당**된다(개별 라우터는 여전히 조사원 자체에 둔다). 기본 그룹(id 1, 「전역」)과 그 라우터(id 1, 「전역 라우터」)는 서버 시작 때 만들어지며 옛 「전역 라우터」의 조사원 선택 단계가 그대로 첫 라우터가 된다.

| 호출 | 설명 |
| --- | --- |
| `GET /api/admin/routers` | `[{ id, name, stage: { steps[] }, groups: ["이 라우터를 쓰는 그룹 이름"…] }]` |
| `POST /api/admin/routers`, `PUT /api/admin/routers/:id` | 본문 `{ name, stage }`(`stage` 는 1~6단계, 개별 라우터와 같은 검증). 이름이 겹치면 `409`, 없는 id 는 `404`(PUT) |
| `DELETE /api/admin/routers/:id` | 그룹이 쓰는(조사원 선택 · 프로시저 선택 어느 쪽이든) 라우터는 `409`(외래 키는 `ON DELETE RESTRICT`) |
| `GET /api/admin/researcher-groups` | `[{ id, name, description, routerId, procedureRouterId, researcherCount }]` |
| `POST /api/admin/researcher-groups`, `PUT /api/admin/researcher-groups/:id` | 본문 `{ name, description?, routerId, procedureRouterId? }`. `routerId` 는 조사원 선택 라우터, `procedureRouterId`(`null`/생략 = 공통 설정의 프로시저 단계)는 이 그룹 조사원의 **프로시저 선택** 라우터(같은 라우터 인스턴스를 후보만 프로시저로 돌린다). 없는 라우터 id 는 `400`, 이름 중복은 `409` |
| `DELETE /api/admin/researcher-groups/:id` | 기본 그룹(1)과 소속 조사원이 있는 그룹은 `409`(조사원을 다른 그룹으로 옮긴 뒤 지운다) |

그룹은 후보 풀이다. 그룹마다 자기 라우터가 **자기 소속 조사원들 안에서만** 고르고, 그룹 사이는 경쟁하지 않는다(`internals.md` 「그룹 라우터 결정」).

## 라우터 설정(`/router`)

공통 설정 하나는 문서(`router_config.pipeline` jsonb)다: **질의 분해(`split`) + 2단계(`procedure`)**. 1단계(조사원 선택)의 파이프라인은 여기 없고 **라우터 인스턴스**(`/routers`)가 가지며 **조사원 그룹**(`/researcher-groups`)에 할당된다(아래). 각 단계(stage)는 라우팅 단계(step)의 **파이프라인**이다. 후보 전체에서 시작해 단계가 위에서 아래로 후보를 더 좁히며, 마지막 단계가 남긴 것이 선택이다. 단계가 후보를 비우면 남은 단계는 돌지 않는다(선택 없음).

```json
{
  "split": { "method": "heuristic", "maxParts": 4, "minChars": 12, "partTopK": 1, "prompt": "…" },
  "procedure":  { "steps": [ { "type": "embedding", "topK": 1, "minScore": 0, "margin": 1, "parts": true, "onError": "keyword" } ] }
}
```

| 필드 | 뜻 |
| --- | --- |
| `split.method` | `none`(나누지 않음) · `heuristic`(문장 끝 · 의문 어미 뒤 쉼표) · `llm`(LLM 이 나눔, 실패하면 heuristic 으로 대신) |
| `split.maxParts` · `minChars` · `partTopK` | 하위 질문 최대 개수(2~8) · 최소 글자(규칙 방식) · 하위 질문 하나에서 고르는 조사원 상한(1~5) |
| `split.prompt` | llm 방식 프롬프트. `{{query}}`, `{{maxParts}}` |
| `steps[]` (stage 당 1~6개) | 아래 단계 종류 |
| 공통 `parts` | 복합 질의의 **하위 질문에도** 이 단계를 적용한다. 끄면 통째 질의에만 쓴다(비싼 LLM 단계용). 하위 질문은 켜진 단계만 거치고 결과를 `partTopK` 개로 자른다 |
| 공통 `onError` | 단계가 실패했을 때(모델 서버 오류, 답 해석 실패): `skip`(이 단계를 건너뛰고 이어감) · `keyword`(이 단계 입력 후보로 키워드 라우팅) · `none`(아무것도 고르지 않음). 실패 사실은 단계 기록과 `mode` 에 남는다 |

| 단계 `type` | 필드 | 동작 |
| --- | --- | --- |
| `embedding` | `topK`, `minScore`(0~1), `margin`(0~1) | 질의와 후보 글의 코사인. `minScore` 미만, 최고 점수에서 `margin` 넘게 뒤처진 후보, 상위 `topK` 밖을 제외한다. `minScore` 0 · `margin` 1 이면 각 기준을 쓰지 않는다 |
| `keyword` | `topK` | 후보 키워드(프로시저는 적용 조건)가 질의에 들어 있는 정도의 상위 `topK`. 맞는 것이 없으면 **비운다**(`keyword-none`). 임의의 후보를 붙이지 않는다 |
| `llm` | `topK`, `prompt`, `showScores`, `allowNone` | 입력 후보 목록을 LLM 에 주고 id 배열로 고르게 한다. 프롬프트 변수 `{{query}}` `{{topK}}` `{{candidates}}`. `showScores` 면 앞 임베딩 단계의 유사도를 목록에 곁들인다. `allowNone` 이면 빈 배열(「없음」)을 존중하고, 아니면 빈 답은 무시하고 입력을 `topK` 개로 줄여 유지한다. 답에 id 배열이 없으면 실패다 |

`GET /api/admin/router` 는 위 문서를, `PUT` 은 같은 모양을 검증해 저장한다(옛 배포가 문서에 남긴 `researcher` 키는 읽을 때 무시하고, 첫 시작에 첫 라우터 인스턴스로 옮겨 간다). `GET /router/defaults` 는 `{ config, stage, prompts }`(공통 설정 기본값, 새 라우터 인스턴스의 시작 `stage`, 프롬프트 기본값)이다.

`POST /api/admin/router/preview` 본문 `{ query, config?, routers?, procedures? }`: `config` 는 저장하지 않은 공통 설정, `routers` 는 저장하지 않은 라우터 단계 `[{ id, stage }]`(그 id 의 저장된 `stage` 대신 쓴다). 응답 `asked[]` 의 각 항목에 `groups`(그룹별 라우터 판정)와 `individual` 이 있다.

`mode`(실행 로그의 「조사원 라우팅」)는 실제로 돈 단계들을 `>` 로 잇는다(예: `embedding>llm`). 실패한 단계는 `llm-failed(사유)->skip` 처럼 남는다. 각 단계의 입력 · 출력 후보 수와 걸린 시간(ms)은 `steps[]` 와 실행 로그 `routing.researcherSteps` 에 있다.

단계 설정이 생기기 전의 단일 방법 설정(`researcherMethod` 등)은 시작할 때 같은 동작의 한 단계로 **자동 변환**된다(이미 `pipeline` 이 있으면 건드리지 않는다).

## 조사원 `config`

| type | config |
| --- | --- |
| `duckduckgo` | `{ topK, rewrite? }` — 검색어는 질의 원문이 아니라 채팅 모델이 웹 검색어 한 줄로 다시 쓴 문장이다(내부 고유명사는 일반어로 바꾸거나 뺀다). `rewrite: false` 면 원문을 보낸다. 모델이 실패하거나 빈 답이면 원문. 원문과 다른 검색어를 썼으면 첫 자료 본문 앞에 `(검색어: …)` 가 붙는다 |
| `pgvector` | `{ table, vectorColumn, textColumn, titleColumn?, reducedColumn?, reducedDim?, snippetChars?, minScore?, idColumn?, identifierSearch?, topK }` — `reducedColumn` 이 있으면 축소 차원으로 후보 topK×8 을 뽑고 전체 차원으로 재순위화한다. `snippetChars`(100~8000, 기본 1200)는 컨텍스트에 싣는 자료 글자 수이며 문장 경계에서 자른다. `minScore`(0~1, 기본 0.72)는 자료(행) 단위 관련도 기준으로, 질의와의 코사인 유사도가 이보다 낮은 행은 버린다(0 이면 거르지 않는다). 자료마다 `score` 가 붙는다. `identifierSearch`(기본 true)가 켜져 있으면 질의 속 식별자(CVE ID · 영문 모델명 · 영문 약어 · 「질문 61」 같은 번호)를 제목/본문에서 문자열로 정확히 찾아 벡터 결과 앞에 붙이고(`match: "identifier"`, `minScore` 면제), 5행을 넘게 걸리는 흔한 표기는 버린다. 번호 참조는 `idColumn`(원본 번호 열)이 있을 때만 쓴다. 순차 검색이라 행이 수천 개 이하인 테이블용이다 |
| `folder` | `{ path, topK }` — `path` 는 볼륨 기준 상대 경로 |
| `codebase` | `{ source: "git" \| "directory", url?, ref?, subPath?, path?, tokenEnv?, projects?, refreshHours?, maxFiles?, maxRepoMB?, maxIndexSeconds?, topK }` — `git` 이면 `url`(https 공개 레포, 계정 정보 · 포트 · 쿼리 금지)을 서버 안에서 얕게(깊이 1) 클론한다. `ref` 는 브랜치 · 태그 이름, `subPath` 는 레포 안 상대 하위 경로. `directory` 이면 `path`(볼륨 기준 상대 경로, `pgdata` · `codebase` 거부)에 미리 받아 둔 코드를 읽는다. 호스트 소스 트리는 루트 `.env` 의 `DUALCONTEXT_WORKSPACE_DIR`(기본 비어 있는 `.docker/workspace`)이 컨테이너 안 `workspace/` 로 **읽기 전용 바인드 마운트**되므로 `path` 는 `workspace/<폴더>` 꼴이다(`.env` · 키 · 인증서류 파일은 색인에서 뺀다). `projects: true`(directory 전용)이면 `path` 의 **하위 폴더 각각을 개별 프로젝트(개별 인덱스)** 로 인식한다(예: `path: "workspace"` 하나로 호스트 개발 폴더 아래 모든 프로젝트). 질의에 프로젝트 이름이 단어로 나오면 그 프로젝트만 읽고(인덱스가 없으면 만들어 기다린다), 이름이 없으면 이미 인덱스가 있는 프로젝트 전체를 읽어 점수순으로 합치며 인덱스가 없는 프로젝트는 뒤에서 하나씩 만든다. 자료 제목 앞에 `[프로젝트]` 가 붙는다. `tokenEnv` 는 토큰을 담은 **서버 환경 변수의 이름**(`DUALCONTEXT_GIT_TOKEN…` 꼴만)이며 토큰 값은 설정에 넣을 수 없다. `refreshHours`(0~720, 기본 24, 0 이면 처음 한 번)는 인덱스 갱신 주기, `maxFiles`(10~5000, 기본 2000) · `maxRepoMB`(1~500, 기본 100) · `maxIndexSeconds`(10~600, 기본 120)는 만들기 상한, `topK`(1~20, 기본 5). 설정이 틀리면 `400`. 자료 제목은 `경로:시작줄-끝줄 종류 이름`, 본문은 소스 조각 뒤에 `calls:` · `called by:` · `file imports:` 구조 줄이 붙는다 |
| `crawler` | 아래 「크롤러 `config`」 |

## 크롤러 `config`

zod 스키마가 저장 때와 실행 때 모두 검증한다(`collect/crawler/config`). 한도를 넘으면 저장이 `400`.

| 필드 | 기본 | 범위 | 뜻 |
| --- | --- | --- | --- |
| `startUrls` | (필수) | 1~10개 | 시작 URL. http/https 만 |
| `allowedDomains` | `[]` | 0~10개 | 허용 도메인(하위 도메인 포함). 비면 시작 URL 의 호스트로 한정 |
| `depth` | 1 | 0~3 | 시작 URL 에서 링크를 따라가는 깊이 |
| `maxPages` | 30 | 1~200 | 한 번의 크롤에서 저장하는 페이지 수 상한 |
| `includePatterns` · `excludePatterns` | `[]` | 각 0~10개 | 경로+쿼리에 대한 정규식. 제외가 먼저 |
| `delayMs` | 1000 | 500~60000 | 같은 호스트 요청 간격. robots.txt 의 `Crawl-delay` 가 더 크면 그 값 |
| `refreshHours` | 24 | 1~720 | 이 시간이 지난 캐시는 질의 때 백그라운드로 재크롤 |
| `maxCrawlSeconds` | 120 | 10~600 | 크롤 한 번의 총 시간 상한(넘으면 거기까지로 색인) |
| `chunkChars` | 1000 | 300~4000 | 청크 길이 |
| `minScore` | 0.5 | 0~1 | 이 코사인 유사도 미만 조각은 버림 |
| `perPage` | 2 | 1~5 | 한 페이지에서 가져오는 조각 수 상한 |
| `topK` | 3 | 1~20 | 돌려주는 조각 수 |

자료의 `title` 은 `페이지 제목 (URL)`, `text` 는 조각, `score` 는 코사인 유사도다.

## 모듈 표면

| Export | 계약 | 위치 |
| --- | --- | --- |
| `createApp(options?)` | Express 앱을 만든다. `checkDatabase`, `admin` 을 주입받는다. 리슨하지 않는다. | `src/server/app.ts` |
| `readEnv(source?)` | `{ port, nodeEnv, databaseUrl, dataDir, llmApiKey }` 검증. 잘못되면 던진다. | `src/server/env.ts` |
