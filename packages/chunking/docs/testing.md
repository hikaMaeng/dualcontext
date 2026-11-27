# 시험

`npm test`(패키지 폴더). 속성 시험: 원문 보존(겹침 제외 덮기), 토큰 상한, 겹침 크기, 결정성. 허깅페이스 카운터는 작은 WordPiece `tokenizer.json` 고정 표본과, 있으면 `TOKENIZER_ORACLE_JSON` 원본으로 확인한다(없으면 그 시험만 건너뛴다).