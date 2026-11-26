# 토큰 사용량 계측

비용 관리의 첫 단계: 어느 일이 입력 · 출력 토큰을 얼마나 썼고, 내놓은 컨텍스트가 몇 토큰인지 실행마다 남긴다.

## 계측 지점

모든 채팅 · 임베딩 요청은 `server/model` 한 곳을 지난다. **HTTP 시도 하나마다** 기록한다(재시도 · 형식 오류 재생성 · 실패 포함).

| 값 | 출처 |
| --- | --- |
| 채팅 입력 · 출력 | 서버의 `usage`(`stream_options.include_usage`). 없으면 토크나이저(`packages/tokenizer`) |
| 추론 토큰 | `usage.completion_tokens_details.reasoning_tokens`, 없으면 받은 `reasoning_content` 를 센 값. **출력에 포함** |
| 임베딩 입력 | 응답의 `usage.prompt_tokens`, 없으면 토크나이저 |
| 서버 값이 0 인데 센 글이 있음 | 보고하지 않은 것으로 보고 토크나이저 값 |
| 서버가 받지 않은 요청(연결 실패 · 오류 상태 코드) | 호출 · 실패 수만, 토큰 0 |
| 받은 뒤 실패 · 취소 | 보낸 프롬프트와 그때까지 받은 글(어림) |
| 임베딩 요청 실패 | 호출 · 실패 수만, 토큰 0 |

`stream_options` 를 모르는 서버(400 에 그 이름이 있음)에는 빼고 다시 보낸다. `finish_reason` 뒤에는 usage 조각을 최대 3초 기다린다.

## 꼬리표

요청을 접수할 때의 비동기 문맥(`server/tokens/scope`)에서 `node`(runNodeKey, 실행 자체의 일은 `query`) · `stage` · `researcher` 를 읽는다. 작업 큐는 접수한 쪽의 문맥에서 일을 돌린다.

| stage | 붙이는 곳 |
| --- | --- |
| `analyze` `prerequisites` `dedupe` `assess` `synthesize` `answer` `evaluate` | `plan/ports` |
| `split` `researcher-routing` `collect` `procedure-routing` `writer` | `augment/base` |
| `answer`(증강 전 · 후) | `answer` |
| `run-search` | 실행 질의의 의미 검색 임베딩(`admin/runs/lifecycle`) |
| `fit` | 상한에 맞추려는 모델 축약 호출(`fit/`, 노드는 그 아이템 · classic, 최종 축약은 노드 `fit`). [예산](context-budget.md) |
| `other` | 아이템 컨텍스트 생성 중 위 단계 밖의 호출 |

## 저장과 노출

* **채팅과 임베딩은 어디에서도 더하지 않는다**(단가 · 서버 · 모델이 다르다). 순수 함수 `splitUsage`.
* **요청마다 그때의 서버 · 모델**: `requests[]`(HTTP 시도 하나씩, `server` 는 계정 정보 · 쿼리를 뺀 주소, 상한 2000개 · 넘은 수는 `droppedRequests`), 모델 호출 기록 `LlmCall.server` · `model`(실패 호출 포함). 합계는 서버 · 모델이 다르면 다른 항목이다.
* `augment_runs.usage`(`RunUsage`, 도메인 `common/model/usage`): `entries[]`(node × stage × kind × server × model × researcher 합계), `materials[]`(노드 · 조사원별 건넨 자료 크기), `contexts{node}`(노드가 만든 컨텍스트), `context`(최종), `tokenizer`. 실행 중 1초 간격 표본, 종료 때 확정.
* 모델 호출 기록(`LlmCall.tokens`): 성공한 시도의 값과 출처(`server` · `estimate` · `mixed`). 자르기 전 글 기준.
* 화면은 **토큰 수만** 보이고 상세(서버 · 모델, 단계, 요청, 출처)는 마우스오버(포커스)로 뜬다: 컨텍스트 N · 채팅 ↑입력 ↓출력 · 임베딩 ◇입력. 위치: 실행 요약(노드별 줄은 펼침), 그래프 노드(SVG title), 노드 패널, 호출 목록, 실행 목록, 라우팅 미리보기. 중복 정리 호출의 합계는 질의 분해(처음 계획) · 평가(보강 라운드) 노드에 합친다. 아이템 패널의 중복 정리 호출 목록에는 호출별 토큰이 보이지만 그 아이템의 합계에는 들지 않는다.
* MCP 응답 머리: `context_tokens`(돌려주는 컨텍스트, 토크나이저) · `input_tokens` · `output_tokens`(채팅) · `embedding_tokens`(임베딩 입력). 그 호출 시점까지의 장부 합이다.

## 한계

* 어림값은 Qwen3.5 토크나이저 기준이다. `qwen36-35b` 는 실서버 대조에서 어림과의 차이가 입력 +10 · 출력 +4 로 일정했다(서버가 글 밖에 더하는 토큰, 어림에는 넣지 않는다). 다른 채팅 모델은 다시 대조해야 한다.
* 이 중계 서버는 임베딩 사용량을 0 으로 보내 임베딩 수는 항상 어림이며, 임베딩 모델의 토크나이저가 아니라 **참고치**다.
* 실행 밖의 호출(백필, 관리자 「지금 크롤」, 실행 목록의 의미 검색)은 기록하지 않는다.
* 여러 실행이 함께 기다리는 공유 작업(크롤 · 임베딩 갱신)은 **시작한 실행**에 잡히고, 그 실행이 끝난 뒤의 요청은 버린다.
* 실행 질의 임베딩은 기다리지 않는 작업이라 아주 짧은 실행에서는 장부가 닫힌 뒤에 끝나 빠질 수 있다.
* 취소 · 시한으로 끊긴 요청 중 장부가 저장 · 닫힌 뒤에 정리가 끝난 것은 빠질 수 있다.
* 단가 · 예산 · 상한은 아직 없다.

비중 · 합산 · 비교와 라우터 판정 기록: [token-composition](token-composition.md).
