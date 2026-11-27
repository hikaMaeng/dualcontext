토큰 카운터: qwen3.5, 변경 전 커밋: 379903d

| 표본 | 글자 | 방식 한도/겹침 | 청크 전→후 | 문장 중간(분할기 판정) 전→후 | 문장 중간(독립 판정) 전→후 | 시간 ms 전→후 | 최대 토큰 후 |
| --- | ---: | --- | --- | --- | --- | --- | ---: |
| docs/api.md | 38622 | markdown 512/64 | 50 → 53 | 7 → 2 | 5 → 2 | 19.2 → 19.1 | 511 |
| docs/api.md | 38622 | markdown 128/16 | 203 → 181 | 176 → 123 | 52 → 28 | 29.7 → 28 | 128 |
| docs/architecture.md | 18049 | markdown 512/64 | 20 → 20 | 3 → 3 | 0 → 0 | 8.4 → 10 | 508 |
| docs/architecture.md | 18049 | markdown 128/16 | 76 → 78 | 88 → 77 | 42 → 36 | 14.6 → 13.4 | 128 |
| docs/constraints.md | 25645 | markdown 512/64 | 31 → 32 | 5 → 0 | 5 → 0 | 11.2 → 11.7 | 505 |
| docs/constraints.md | 25645 | markdown 128/16 | 142 → 124 | 117 → 55 | 63 → 11 | 18.8 → 17.7 | 128 |
| docs/context-budget.md | 6745 | markdown 512/64 | 14 → 14 | 3 → 0 | 3 → 0 | 1.8 → 2 | 506 |
| docs/context-budget.md | 6745 | markdown 128/16 | 43 → 45 | 23 → 0 | 23 → 1 | 4.2 → 4.2 | 127 |
| docs/crawler.md | 3615 | markdown 512/64 | 6 → 6 | 0 → 0 | 0 → 0 | 0.5 → 0.5 | 432 |
| docs/crawler.md | 3615 | markdown 128/16 | 20 → 20 | 1 → 0 | 6 → 4 | 1.8 → 1.7 | 128 |
| docs/dataset-design.md | 14825 | markdown 512/64 | 25 → 25 | 6 → 0 | 6 → 1 | 4.8 → 4.6 | 509 |
| docs/dataset-design.md | 14825 | markdown 128/16 | 91 → 87 | 43 → 2 | 40 → 9 | 9.8 → 8.7 | 128 |
| docs/execution-design.md | 21042 | markdown 512/64 | 32 → 31 | 8 → 0 | 7 → 0 | 8.2 → 9.9 | 511 |
| docs/execution-design.md | 21042 | markdown 128/16 | 140 → 134 | 112 → 20 | 107 → 24 | 18 → 16.8 | 128 |
| docs/gap-design.md | 5548 | markdown 512/64 | 16 → 16 | 0 → 0 | 0 → 0 | 0.8 → 1 | 396 |
| docs/gap-design.md | 5548 | markdown 128/16 | 30 → 30 | 4 → 0 | 5 → 2 | 2.3 → 2.3 | 127 |
| docs/internals.md | 42563 | markdown 512/64 | 63 → 58 | 27 → 0 | 28 → 1 | 21.6 → 23.9 | 512 |
| docs/internals.md | 42563 | markdown 128/16 | 264 → 239 | 186 → 7 | 171 → 3 | 31.1 → 26.7 | 128 |
| docs/mcp-design.md | 8850 | markdown 512/64 | 17 → 17 | 3 → 0 | 3 → 0 | 2.5 → 2.5 | 505 |
| docs/mcp-design.md | 8850 | markdown 128/16 | 57 → 54 | 23 → 0 | 26 → 4 | 6.4 → 5.7 | 128 |
| docs/mcp-guide.md | 6272 | markdown 512/64 | 14 → 14 | 1 → 0 | 1 → 0 | 1.6 → 1.8 | 472 |
| docs/mcp-guide.md | 6272 | markdown 128/16 | 39 → 36 | 12 → 0 | 14 → 1 | 3.8 → 3.5 | 128 |
| docs/overview.md | 4340 | markdown 512/64 | 10 → 10 | 0 → 0 | 0 → 0 | 0.6 → 0.8 | 481 |
| docs/overview.md | 4340 | markdown 128/16 | 28 → 25 | 14 → 0 | 12 → 0 | 2.3 → 2.2 | 126 |
| docs/routing-authoring-design.md | 7957 | markdown 512/64 | 17 → 17 | 2 → 0 | 3 → 1 | 2.1 → 2.2 | 489 |
| docs/routing-authoring-design.md | 7957 | markdown 128/16 | 57 → 56 | 23 → 4 | 29 → 7 | 6.1 → 5.5 | 127 |
| docs/testing.md | 19222 | markdown 512/64 | 37 → 35 | 17 → 0 | 14 → 0 | 9.2 → 8.5 | 503 |
| docs/testing.md | 19222 | markdown 128/16 | 96 → 94 | 87 → 41 | 81 → 33 | 14.9 → 11.9 | 128 |
| docs/token-composition.md | 1434 | markdown 512/64 | 5 → 5 | 0 → 0 | 0 → 0 | 0.2 → 0.3 | 376 |
| docs/token-composition.md | 1434 | markdown 128/16 | 9 → 9 | 2 → 0 | 2 → 0 | 0.5 → 0.6 | 128 |
| docs/token-usage.md | 2947 | markdown 512/64 | 5 → 5 | 0 → 0 | 0 → 0 | 0.4 → 0.5 | 482 |
| docs/token-usage.md | 2947 | markdown 128/16 | 19 → 18 | 7 → 0 | 8 → 0 | 1.7 → 1.9 | 126 |
| docs/usage.md | 15404 | markdown 512/64 | 28 → 27 | 7 → 0 | 8 → 1 | 6.3 → 7.7 | 511 |
| docs/usage.md | 15404 | markdown 128/16 | 100 → 93 | 68 → 11 | 66 → 14 | 12.2 → 11.5 | 127 |
| sample-chromium.pdf | 1115 | recursive 512/64 | 1 → 1 | 0 → 0 | 0 → 0 | 0.1 → 0.2 | 432 |
| sample-chromium.pdf | 1115 | recursive 128/16 | 4 → 4 | 3 → 0 | 5 → 3 | 0.5 → 0.5 | 126 |
| sample-pymupdf.pdf | 1114 | recursive 512/64 | 1 → 1 | 0 → 0 | 0 → 0 | 0.1 → 0.2 | 434 |
| sample-pymupdf.pdf | 1114 | recursive 128/16 | 4 → 4 | 3 → 0 | 5 → 3 | 0.5 → 0.5 | 126 |
| sample.docx | 1178 | recursive 512/64 | 1 → 1 | 0 → 0 | 0 → 0 | 0.1 → 0.1 | 446 |
| sample.docx | 1178 | recursive 128/16 | 4 → 5 | 2 → 0 | 2 → 0 | 0.4 → 0.5 | 126 |

| 한도/겹침 | 청크 합 전→후 | 분할기 판정 합 전→후 | 독립 판정 합 전→후 | 시간 합 ms 전→후 |
| --- | --- | --- | --- | --- |
| 512/64 | 393 → 388 | 89 → 5 | 83 → 6 | 99.7 → 107.5 |
| 128/16 | 1426 → 1336 | 994 → 340 | 759 → 183 | 179.6 → 163.8 |
