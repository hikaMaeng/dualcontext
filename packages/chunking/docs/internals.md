# 내부

## 결정

* 크기 맞춤은 문자 위치 이분 탐색으로 센다: `tokenizer` 패키지에 인코딩 위치(offset)가 없다.
* 이 패키지는 `tokenizer` 에 의존하지 않고 `TokenCounter` 모양만 받는다: 내장 BPE 와 허깅페이스 토크나이저를 같은 자리에 꽂기 위해서다.
* 저장 설정 타입(`dualcontext_domain` 의 `DatasetChunking`)과 같은 필드를 쓰되 import 하지 않는다: 도메인 밖의 독립 패키지로 둔다.