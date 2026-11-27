// compare.json → 마크다운 표(변경 전 · 후 나란히) + 합계.
import { readFileSync } from "node:fs";
const data = JSON.parse(readFileSync(process.argv[2], "utf8"));
const key = (r) => `${r.sample}|${r.config}`;
const pairs = new Map();
for (const r of data.rows) {
  const p = pairs.get(key(r)) ?? {};
  p[r.version] = r;
  pairs.set(key(r), p);
}
console.log(`토큰 카운터: ${data.counter}, 변경 전 커밋: ${data.commitBefore}\n`);
console.log("| 표본 | 글자 | 방식 한도/겹침 | 청크 전→후 | 문장 중간(분할기 판정) 전→후 | 문장 중간(독립 판정) 전→후 | 시간 ms 전→후 | 최대 토큰 후 |");
console.log("| --- | ---: | --- | --- | --- | --- | --- | ---: |");
const total = {};
for (const [, p] of pairs) {
  const b = p.before, a = p.after;
  console.log(`| ${b.sample} | ${b.chars} | ${b.config} | ${b.chunks} → ${a.chunks} | ${b.segmenterCuts} → ${a.segmenterCuts} | ${b.oracleCuts} → ${a.oracleCuts} | ${b.ms} → ${a.ms} | ${a.maxTokens} |`);
  const t = (total[b.config.split(" ")[1]] ??= { cb: 0, ca: 0, sb: 0, sa: 0, ob: 0, oa: 0, mb: 0, ma: 0 });
  t.cb += b.chunks; t.ca += a.chunks; t.sb += b.segmenterCuts; t.sa += a.segmenterCuts; t.ob += b.oracleCuts; t.oa += a.oracleCuts; t.mb += b.ms; t.ma += a.ms;
}
console.log("\n| 한도/겹침 | 청크 합 전→후 | 분할기 판정 합 전→후 | 독립 판정 합 전→후 | 시간 합 ms 전→후 |");
console.log("| --- | --- | --- | --- | --- |");
for (const [label, t] of Object.entries(total)) console.log(`| ${label} | ${t.cb} → ${t.ca} | ${t.sb} → ${t.sa} | ${t.ob} → ${t.oa} | ${t.mb.toFixed(1)} → ${t.ma.toFixed(1)} |`);
