// 서버 번들 옆에 토크나이저 자산을 둔다(번들은 자산 파일을 담지 않는다). 위치는 src/server/tokens/location 이 읽는다.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const source = createRequire(import.meta.url).resolve("tokenizer/assets/qwen35.merges.gz");
const target = new URL("../dist/server/tokenizer/", import.meta.url);
mkdirSync(target, { recursive: true });
copyFileSync(source, new URL("qwen35.merges.gz", target));
