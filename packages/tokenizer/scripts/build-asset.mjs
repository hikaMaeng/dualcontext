// Hugging Face tokenizer.json(바이트 수준 BPE)에서 토큰 수 세기에 필요한 것(병합 순서 · 특수 토큰)만 뽑아 gzip 자산을 만든다.
// 사용: node scripts/build-asset.mjs <tokenizer.json> <이름> <출력.gz>
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const [source, name, output] = process.argv.slice(2);
if (!source || !name || !output) throw new Error("usage: build-asset.mjs <tokenizer.json> <name> <output.gz>");
const raw = readFileSync(source);
const json = JSON.parse(raw.toString("utf8"));
const steps = json.pre_tokenizer?.pretokenizers ?? [];
if (json.model?.type !== "BPE" || !steps.some((step) => step.type === "ByteLevel")) throw new Error("only byte-level BPE is supported");
const merges = json.model.merges.map((merge) => (Array.isArray(merge) ? merge.join(" ") : merge));
const header = {
  name,
  sourceSha256: createHash("sha256").update(raw).digest("hex"),
  normalizer: json.normalizer?.type ?? null,
  pattern: steps.find((step) => step.type === "Split")?.pattern?.Regex ?? null,
  specials: json.added_tokens.map((token) => token.content)
};
writeFileSync(output, gzipSync([JSON.stringify(header), ...merges].join("\n"), { level: 9 }));
console.log(JSON.stringify({ output, merges: merges.length, specials: header.specials.length, sourceSha256: header.sourceSha256, normalizer: header.normalizer }));
