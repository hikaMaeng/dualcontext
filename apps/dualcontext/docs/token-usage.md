# 토큰 사용량 계측

비용 관리의 첫 단계: 어느 일이 입력 · 출력 토큰을 얼마나 썼고, 내놓은 컨텍스트가 몇 토큰인지 실행마다 남긴다.

## 계측 지점

모든 채팅 · 임베딩 요청은 `server/model` 한 곳을 지난다. **HTTP 시도 하나마다** 기록한다(재시도 · 형식 오류 재생성 · 실패 포함).

| 값 | 출처 |
| --- | --- |
| 채팅 입력 · 출력 | 서버의 `usage`(`stream_options.include_usage`). 없으면 토크나이저(`packages/tokenizer`) |
| 추론 토큰 | `usage.completion_tokens_details.reasoning_tokens`, 없으면 받은 `reasoning_content` 를 센 값. **출력에 포함** |
| 임베딩 입력 | 응답의 `usage.prompt_tokens`, 없으면 토크나이저 |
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
| `other` | 아이템 컨텍스트 생성 중 위 단계 밖의 호출 |

## 저장과 노출

* `augment_runs.usage`(`RunUsage`, 도메인 `common/model/usage`): `entries[]`(node × stage × kind × model × researcher 합계), `materials[]`(노드 · 조사원별 건넨 자료 크기), `contexts{node}`(노드가 만든 컨텍스트), `context`(최종), `tokenizer`. 실행 중 1초 간격 표본, 종료 때 확정.
* 모델 호출 기록(`LlmCall.tokens`): 성공한 시도의 값과 출처(`server` · `estimate` · `mixed`). 자르기 전 글 기준.
* 화면: 실행 요약(최종 컨텍스트 · 합계 · 단계별 · 노드별 · 조사원별), 그래프 노드(↑입력 ↓출력), 노드 패널, 호출 목록, 실행 목록, 라우팅 미리보기. 중복 정리 호출의 합계는 질의 분해(처음 계획) · 평가(보강 라운드) 노드에 합친다. 아이템 패널의 중복 정리 호출 목록에는 호출별 토큰이 보이지만 그 아이템의 합계에는 들지 않는다.
* MCP 응답 머리: `context_tokens`(돌려주는 컨텍스트, 토크나이저) · `input_tokens` · `output_tokens`(그 호출 시점까지의 장부 합, 채팅 + 임베딩).

## 한계

* 어림값은 Qwen3.5 토크나이저 기준이다. 운영 모델 · 임베딩 모델과의 일치는 서버 `usage` 와 대조하기 전에는 **미확인**이다. 입력 어림에는 서버가 붙이는 대화 템플릿 토큰이 없다.
* 실행 밖의 호출(백필, 관리자 「지금 크롤」, 실행 목록의 의미 검색)은 기록하지 않는다.
* 여러 실행이 함께 기다리는 공유 작업(크롤 · 임베딩 갱신)은 **시작한 실행**에 잡히고, 그 실행이 끝난 뒤의 요청은 버린다.
* 실행 질의 임베딩은 기다리지 않는 작업이라 아주 짧은 실행에서는 장부가 닫힌 뒤에 끝나 빠질 수 있다.
* 취소 · 시한으로 끊긴 요청 중 장부가 저장 · 닫힌 뒤에 정리가 끝난 것은 빠질 수 있다.
* 단가 · 예산 · 상한은 아직 없다.
