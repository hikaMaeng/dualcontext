// (c) 분석: 실제 적재 청크(extract.json)로 ① 원문(source.json) 대비 추출 품질 ② 토크나이저별 토큰 수를 잰다.
// 사용: node acceptance/analyze-extract.mjs <extract.json> <source.json> <tokenizer.json 폴더(모델별 하위 폴더)>
// 토큰: 내장 = packages/tokenizer(dist, 앱이 묶는 것과 같은 패키지), 모델 = @huggingface/tokenizers 0.2.0(앱의 chunking 패키지와 같은 라이브러리, add_special_tokens:false).
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { Tokenizer } from "@huggingface/tokenizers";
import { loadCounter } from "../../../../packages/tokenizer/dist/index.js";
import { save } from "./lib.mjs";

const [extractFile, sourceFile, tokDir] = process.argv.slice(2);
const extract = JSON.parse(readFileSync(extractFile, "utf8"));
const source = JSON.parse(readFileSync(sourceFile, "utf8"));

// ---- ① 추출 품질 ----
// 호환 문자(µ U+00B5 → μ U+03BC 처럼 PDF 글꼴의 ToUnicode 가 바꾸는 것)는 NFKC 로 맞춘 뒤 비교하고, 바뀐 수는 따로 센다.
const ws = (s) => s.normalize("NFKC").replace(/\s+/g, " ").trim();
const bare = (s) => s.normalize("NFKC").replace(/[\s|#*]/g, "").replace(/-{3,}/g, "");
const rawBare = (s) => s.replace(/[\s|#*]/g, "").replace(/-{3,}/g, "");
const units = [
  { kind: "title", text: source.title },
  ...source.sections.flatMap((s) => [{ kind: "heading", text: s.heading }, ...s.paragraphs.map((p) => ({ kind: "paragraph", text: p }))]),
  ...source.table.header.map((c) => ({ kind: "cell", text: c })),
  ...source.table.rows.flatMap((r) => r.map((c) => ({ kind: "cell", text: c }))),
  ...source.after.map((p) => ({ kind: "paragraph", text: p }))
];
const sourceSpaced = ws(units.map((u) => u.text).join(" "));

function levenshteinRatio(a, b) {
  const n = a.length, m = b.length;
  let prev = Array.from({ length: m + 1 }, (_, j) => j), cur = new Array(m + 1);
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return 1 - prev[m] / Math.max(n, m, 1);
}

const docs = [...new Set(extract.builtin.chunks.map((c) => c.docId))];
const quality = docs.map((docId) => {
  const chunks = extract.builtin.chunks.filter((c) => c.docId === docId);
  const text = chunks.map((c) => c.body).join("\n");
  const flat = ws(text), stripped = bare(text);
  let lastPos = -1, ordered = 0;
  const unitRows = units.map((u) => {
    const exact = flat.includes(ws(u.text));
    const pos = stripped.indexOf(bare(u.text), Math.max(lastPos, 0));
    const ignoringSpace = stripped.includes(bare(u.text));
    const compatChanged = ignoringSpace && !rawBare(text).includes(rawBare(u.text));
    if (pos >= 0 && pos >= lastPos) { ordered += 1; lastPos = pos; }
    return { kind: u.kind, text: u.text.slice(0, 40), exact, ignoringSpace, compatChanged };
  });
  const lines = text.split("\n");
  const tableRows = [source.table.header, ...source.table.rows].map((row) => {
    const line = lines.find((l) => { let at = 0; return row.every((c) => { const i = ws(l).indexOf(ws(c), at); if (i < 0) return false; at = i + ws(c).length; return true; }); });
    return { row: row[0], oneLine: line !== undefined, rendered: line?.slice(0, 120) ?? null };
  });
  // 한글 사이에 생긴 공백 · 줄바꿈 중 원문에는 없는 것(쪽 줄바꿈이 낱말 가운데를 끊은 흔적).
  const spurious = [];
  // 앞 조각은 lookahead 로 잡아 겹치는 일치(「판형 열교환\n기」의 두 번째 공백)도 본다.
  for (const match of text.matchAll(/([가-힣]{1,3})(?=(\s+)([가-힣]{1,3}))/g)) {
    const joined = match[1] + match[3];
    if (sourceSpaced.includes(joined) && !sourceSpaced.includes(`${match[1]} ${match[3]}`)) spurious.push(JSON.stringify(match[1] + match[2] + match[3]));
  }
  const bySource = Object.fromEntries(["title", "heading", "paragraph", "cell"].map((k) => {
    const rows = unitRows.filter((r) => r.kind === k);
    return [k, { total: rows.length, exact: rows.filter((r) => r.exact).length, ignoringSpace: rows.filter((r) => r.ignoringSpace).length }];
  }));
  return {
    docId, chunks: chunks.length, chars: text.length, title: chunks[0]?.title,
    units: units.length, exact: unitRows.filter((r) => r.exact).length, ignoringSpace: unitRows.filter((r) => r.ignoringSpace).length, ordered,
    compatChanged: unitRows.filter((r) => r.compatChanged).map((r) => r.text),
    bySource, similarityNoSpace: Number(levenshteinRatio(bare(units.map((u) => u.text).join("")), stripped).toFixed(4)),
    tableRowsOnOneLine: tableRows.filter((r) => r.oneLine).length, tableRows, spuriousBreaks: spurious.length, spuriousExamples: spurious.slice(0, 6),
    missing: unitRows.filter((r) => !r.ignoringSpace).map((r) => r.text), notExact: unitRows.filter((r) => r.ignoringSpace && !r.exact).map((r) => r.text)
  };
});

// ---- ② 토큰 수 ----
const builtin = loadCounter();
const models = existsSync(tokDir) ? readdirSync(tokDir).filter((d) => existsSync(path.join(tokDir, d, "tokenizer.json"))) : [];
const counters = [];
for (const dir of models) {
  let json;
  try { json = JSON.parse(readFileSync(path.join(tokDir, dir, "tokenizer.json"), "utf8")); } catch { continue; } // gated 모델의 401 본문
  if (typeof json?.model !== "object") continue;
  const tokenizer = new Tokenizer(json, {});
  counters.push({ name: dir.replace("__", "/"), count: (t) => (t === "" ? 0 : tokenizer.encode(t, { add_special_tokens: false }).ids.length) });
}
const perChunk = extract.builtin.chunks.map((c) => {
  const row = { docId: c.docId, chunkIndex: c.chunkIndex, chars: c.body.length, db: c.tokenCount, builtin: builtin.count(c.body) };
  for (const counter of counters) row[counter.name] = counter.count(c.body);
  return row;
});
const sum = (key) => perChunk.reduce((s, r) => s + r[key], 0);
const max = (key) => Math.max(...perChunk.map((r) => r[key]));
const summary = [{ name: "builtin (Qwen3.5 BPE)", total: sum("builtin"), max: max("builtin"), over128: perChunk.filter((r) => r.builtin > 128).length }]
  .concat(counters.map((c) => ({ name: c.name, total: sum(c.name), max: max(c.name), over128: perChunk.filter((r) => r[c.name] > 128).length })))
  .map((s) => ({ ...s, ratioToBuiltin: Number((s.total / sum("builtin")).toFixed(3)) }));
const byDoc = docs.map((docId) => {
  const rows = perChunk.filter((r) => r.docId === docId);
  const o = { docId, chunks: rows.length, chars: rows.reduce((s, r) => s + r.chars, 0), builtin: rows.reduce((s, r) => s + r.builtin, 0) };
  for (const c of counters) o[c.name] = rows.reduce((s, r) => s + r[c.name], 0);
  return o;
});
// 앱의 HF 토크나이저 빌드(B): DB token_count 와 같은 라이브러리로 다시 센 값.
const hfName = extract.hfModel;
const hfCounter = counters.find((c) => c.name === hfName);
const hfAudit = hfCounter ? extract.hf.chunks.map((c) => ({ docId: c.docId, chunkIndex: c.chunkIndex, db: c.tokenCount, recount: hfCounter.count(c.body) })) : null;
const result = {
  quality,
  tokens: { dbEqualsBuiltin: perChunk.every((r) => r.db === r.builtin), summary, byDoc, perChunk },
  hfBuild: hfAudit && { model: hfName, chunks: hfAudit.length, dbEqualsRecount: hfAudit.every((r) => r.db === r.recount), maxDb: Math.max(...hfAudit.map((r) => r.db)), builtinChunks: extract.builtin.chunks.length }
};
save("analyze-extract.json", result);
console.log(JSON.stringify({ quality: quality.map(({ tableRows, spuriousExamples, ...q }) => ({ ...q, spuriousExamples })), tokens: { dbEqualsBuiltin: result.tokens.dbEqualsBuiltin, summary, byDoc }, hfBuild: result.hfBuild }, null, 1));
