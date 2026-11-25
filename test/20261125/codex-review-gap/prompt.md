# 설계안 리뷰 (코드를 고치지 말고 지적만 하라)

## 먼저: 실코드 병행 검증
설계 문서 `apps/dualcontext/docs/gap-design.md` 가 인용하거나 전제하는 코드 경로를 이번 회차에 직접 열어 대조하라. 각 전제에 정확 / 부정확 / 근거불일치를 붙이고, 모든 지적에 `파일:라인` 근거를 달아라.
대조 시작점:
- packages/dualcontext_domain/src/server/plan/ (index, build, ports, reevaluate, dependencies, assemble)
- packages/dualcontext_domain/src/server/augment/index.ts, augment/select.ts
- packages/dualcontext_domain/src/common/model/plan, model/run-node
- apps/dualcontext/src/server/plan/ (ports, parse, provided, prompts, config)
- apps/dualcontext/src/server/augment/ (index.ts 의 planResult, base)
- apps/dualcontext/src/server/admin/runs/ (lifecycle, nodes), writer/, collect/

## 사용자 요구(원문)
"그 표준 절차로 설계안 문서를 작성하고 코덱스 리뷰 1회로 보완한뒤 바로 구현"

"그 표준 절차"의 합의 내용: 모든 컨텍스트 노드에서 1) 필요 사실 나열 2) 주어진 컨텍스트와 대조(근거 인용을 코드가 검증) 3) 빈틈이 있으면 그 빈틈으로 조사원 라우팅·수집, 없으면 라우팅 생략 4) 라이터는 주어진 컨텍스트 + 새 자료. 잎 노드는 판정 호출 없이 조사. 판정 실패·애매하면 조사. 검색 질의는 초기에는 빈틈으로 대체하지 않고 `이름: 설명`에 덧붙인다. 판정과 라이터는 같은 글을 본다. 생략과 라우터의 선택 0개는 기록에서 구별된다.

## 봐 줄 축
1. 설계의 정확성: 위 합의와 어긋나는 곳, 빠진 계약 변경, 기존 코드 때문에 설계대로 동작하지 않을 곳(planResult, 재빌드, reevaluate, 부분 trace, 노드 문서 병합, 결과의 pairs/routing 파생, run 목록 필터, MCP 빈 결과 처리, 마감 시한 부분 결과 등)
2. 판정 규칙의 허점: 잘못 생략하게 되는 입력
3. 실패·취소·동시성·상한
4. 과하거나 빼도 되는 것

## 출력
발견마다: 심각도(높음/중간/낮음) / 파일:라인 / 무엇이 틀렸나 / 어떤 입력에서 깨지나 / 고칠 방향. 심각도 순. 한국어. 구현은 아직 없다.
