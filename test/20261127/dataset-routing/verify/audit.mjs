// 빌드 테이블 감사: DB token_count 와 호스트 tokenizer 재계산, (doc_id, chunk_index) 중복, 문서 수. 사용: node verify/audit.mjs <table> <maxTokens>
import { execFileSync } from "node:child_process";
const [table, max] = process.argv.slice(2); const maxTokens = Number(max);
const psql = (sql) => execFileSync("docker", ["exec", "dualcontext", "psql", "-U", "postgres", "-d", "dualcontext", "-At", "-F", "\t", "-c", sql], { encoding: "utf8", maxBuffer: 1 << 30 }).trim();
const db = psql(`select count(*), max(token_count), sum(case when token_count > ${maxTokens} then 1 else 0 end), count(distinct (doc_id, chunk_index)), count(distinct doc_id), count(distinct regexp_replace(doc_id, '#.*$', '')) from "${table}"`).split("\t").map(Number);
const { loadCounter } = await import(new URL("../../../../packages/tokenizer/dist/index.js", import.meta.url).href);
const counter = loadCounter(); let recountMax = 0, recountOver = 0, n = 0;
const bodies = JSON.parse(psql(`select coalesce(json_agg(body), '[]') from "${table}"`));
for (const b of bodies) { const c = counter.count(b); n++; if (c > recountMax) recountMax = c; if (c > maxTokens) recountOver++; }
console.log(JSON.stringify({ table, maxTokens, rows: db[0], dbMaxTokenCount: db[1], dbOver: db[2], distinctDocChunk: db[3], distinctDocId: db[4], distinctFiles: db[5], recountRows: n, recountMax, recountOver }));
