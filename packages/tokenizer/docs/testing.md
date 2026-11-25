# 시험

`npm test`(패키지 폴더). 외부 기준은 `@huggingface/tokenizers` 에 원본 `tokenizer.json` 을 넣은 결과이며 고정 표본 · 의사 난수 글 · 저장소 파일의 토큰 수가 같아야 한다. 원본은 `TOKENIZER_ORACLE_JSON` 또는 Hugging Face 캐시에서 찾고, 없으면 그 시험만 **건너뛴다**(통과가 아니다).
