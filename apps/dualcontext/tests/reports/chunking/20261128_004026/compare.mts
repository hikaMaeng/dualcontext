// 변경 전(379903d, git archive 로 꺼낸 old/) · 후(작업 트리) 청킹 비교: 청크 수, 문장 중간 절단 수(두 판정), 처리 시간.
// 실행: (apps/dualcontext 에서) node --import tsx <이 파일>
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { chunkText as chunkOld } from "../old/packages/chunking/src/chunk/index.ts";
import { chunkText as chunkNew, countMidSentenceCuts, findAtoms, sentenceBoundaries } from "file:///F:/dev/dualcontext/.claude/worktrees/dataset-routing/packages/chunking/src/index.ts";
import { parsePdf } from "file:///F:/dev/dualcontext/.claude/worktrees/dataset-routing/apps/dualcontext/src/server/datasets/parse/pdf/index.ts";
import { parseDocx } from "file:///F:/dev/dualcontext/.claude/worktrees/dataset-routing/apps/dualcontext/src/server/datasets/parse/docx/index.ts";
import { tokenCounter } from "file:///F:/dev/dualcontext/.claude/worktrees/dataset-routing/apps/dualcontext/src/server/tokens/counter/index.ts";

const root = "F:/dev/dualcontext/.claude/worktrees/dataset-routing";
const counter = tokenCounter();

async function extract(file: string, parser: typeof parsePdf): Promise<string> {
  const bytes = readFileSync(file);
  const source = {
    path: path.basename(file),
    size: bytes.length,
    format: null,
    stream: async function* () {
      yield new Uint8Array(bytes);
    },
    slice: async (start: number, end: number) => bytes.buffer.slice(bytes.byteOffset + start, bytes.byteOffset + end)
  };
  for await (const record of parser(source as never)) if (record.kind === "document") return record.text;
  throw new Error(`no text in ${file}`);
}

type Sample = { name: string; text: string; markdown: boolean };
const samples: Sample[] = [];
const docsDir = path.join(root, "apps/dualcontext/docs");
for (const name of readdirSync(docsDir).filter((n) => n.endsWith(".md")).sort()) samples.push({ name: `docs/${name}`, text: readFileSync(path.join(docsDir, name), "utf8"), markdown: true });
const out = path.join(root, "test/20261127/dataset-routing/acceptance/samples/out");
samples.push({ name: "sample-chromium.pdf", text: await extract(path.join(out, "sample-chromium.pdf"), parsePdf), markdown: false });
samples.push({ name: "sample-pymupdf.pdf", text: await extract(path.join(out, "sample-pymupdf.pdf"), parsePdf), markdown: false });
samples.push({ name: "sample.docx", text: await extract(path.join(out, "sample.docx"), parseDocx as never), markdown: false });

/**
 * 독립 판정(분할기 규칙과 따로 만든 단순 규칙): 위치 p(공백 건너뜀)가 깨끗한 경계인지.
 * 깨끗함 = 글 처음 · 끝, 앞 공백 구간에 빈 줄이 있음, 앞 글자(닫는 따옴표 · 괄호 제외)가 . ! ? … 。 ！ ？ : 이거나 한국어 종결 음절(다 요 까 죠 음 함 임 됨),
 * 또는 p 가 줄 시작이고 그 줄이 목록 · 제목 · 표 · 인용 · 펜스 표지로 시작하거나 앞 줄이 제목 · 표 줄.
 */
function cleanAt(text: string, p: number): boolean {
  let q = p;
  while (q < text.length && /\s/.test(text[q])) q++;
  if (q >= text.length) return true;
  let b = q;
  while (b > 0 && /\s/.test(text[b - 1])) b--;
  if (b === 0) return true;
  if (/\n[ \t]*\n/.test(text.slice(b, q))) return true;
  let c = b - 1;
  while (c > 0 && /["'”’)\]」』»*_`]/.test(text[c])) c--;
  if (/[.!?…。！？:：]/.test(text[c]) || /[다요까죠음함임됨]/.test(text[c])) return true;
  const lineStart = text.lastIndexOf("\n", q - 1) + 1;
  if (lineStart === q || /^\s*$/.test(text.slice(lineStart, q))) {
    const line = text.slice(q, text.indexOf("\n", q) < 0 ? text.length : text.indexOf("\n", q));
    if (/^(?:[-*+•]\s|\d{1,3}[.)]\s|#{1,6}\s|\||>|```|~~~)/.test(line)) return true;
    const prevStart = text.lastIndexOf("\n", lineStart - 2) + 1;
    const prev = text.slice(prevStart, lineStart - 1);
    if (/^\s*(?:#{1,6}\s|\|)/.test(prev)) return true;
  }
  return false;
}

function oracleCuts(text: string, chunks: { start: number; end: number }[]): number {
  let n = 0;
  for (const chunk of chunks) {
    if (!cleanAt(text, chunk.start)) n++;
    if (!cleanAt(text, chunk.end)) n++;
  }
  return n;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

type Row = { unexplained: number; sample: string; chars: number; config: string; version: string; chunks: number; segmenterCuts: number; oracleCuts: number; ms: number; maxTokens: number };
const rows: Row[] = [];
const configs = [
  { label: "512/64", maxTokens: 512, overlapTokens: 64 },
  { label: "128/16", maxTokens: 128, overlapTokens: 16 }
];
for (const sample of samples) {
  const method = sample.markdown ? "markdown" : "recursive";
  const boundaries = sentenceBoundaries(sample.text, 0, sample.text.length, findAtoms(sample.text, 0, sample.text.length));
  for (const config of configs) {
    const options = { method, maxTokens: config.maxTokens, overlapTokens: config.overlapTokens, minTokens: 0, headingPrefix: process.env.HP !== "0", stripFrontMatter: false, reservedTokens: 0 } as const;
    for (const [version, run] of [["before", chunkOld], ["after", chunkNew]] as const) {
      const times: number[] = [];
      let result = run(sample.text, options as never, counter);
      for (let k = 0; k < 5; k++) {
        const started = performance.now();
        result = run(sample.text, options as never, counter);
        times.push(performance.now() - started);
      }
      rows.push({
        sample: sample.name,
        chars: sample.text.length,
        config: `${method} ${config.label}`,
        version,
        chunks: result.chunks.length,
        segmenterCuts: countMidSentenceCuts(sample.text, 0, sample.text.length, result.chunks, boundaries),
        // 분할기 경계가 아닌 청크 경계 중, 그 위치를 품은 문장 단위가 한도 이하인 것(설명되지 않는 절단). 0 이어야 한다.
        unexplained: (() => {
          const at = boundaries.map((b) => b.at);
          const set = new Set(at);
          let n = 0;
          for (const chunk of result.chunks) for (const p of [chunk.start, chunk.end]) {
            let q = p;
            while (q < sample.text.length && /\s/.test(sample.text[q])) q++;
            if (q >= sample.text.length || q === 0 || set.has(q)) continue;
            let k = at.length - 1;
            while (k >= 0 && at[k] > q) k--;
            const unit = sample.text.slice(k >= 0 ? at[k] : 0, k + 1 < at.length ? at[k + 1] : sample.text.length).trim();
            if (counter.count(unit) <= config.maxTokens) n++;
          }
          return n;
        })(),
        oracleCuts: oracleCuts(sample.text, result.chunks),
        ms: Math.round(median(times) * 10) / 10,
        maxTokens: Math.max(0, ...result.chunks.map((c) => c.tokens))
      });
    }
  }
}
console.log(JSON.stringify({ counter: counter.name, commitBefore: "379903d", rows }, null, 1));
