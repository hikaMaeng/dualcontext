# 목적

데이터셋 빌드(`apps/dualcontext/src/server/datasets/build`)와 미리보기가 문서 · 행을 **토큰 수 기준**으로 자른다. 기본(재귀 · 마크다운)은 모델 호출 없이 청크를 문장 단위 경계에서만 시작하고 끝내며, 선택형 의미 청킹은 같은 문장 단위를 임베딩해 뜻이 바뀌는 곳에서 나눈다(임베딩은 호출자가 포트로 준다). 토크나이저는 `TokenCounter` 모양(`{ name, count }`)만 받는다: 내장 Qwen3.5 BPE(`tokenizer` 패키지) 또는 임베딩 모델의 `tokenizer.json`(`createHfCounter`). 설계: [데이터 기반 조사원 설계](../../../apps/dualcontext/docs/dataset-design.md#청킹).

크롤러의 글자 수 청킹(`server/collect/crawler/chunk`)은 이 패키지를 쓰지 않는다(바꾸면 크롤 캐시가 다시 만들어진다).