// 최종 축약의 표기 손실 분석(읽기만): 저장된 실행의 축약 전 글과 모델 응답으로 판정을 재현하고, 손실의 갈래를 잰다.
// 제품 코드는 빌드 산출물(packages/dualcontext_domain/dist)을 그대로 부른다. 토큰 수는 원본 토크나이저(@huggingface/tokenizers)로 센다.
// 사용: npm run build && node test/20261126/fitloss/run.mjs <실행 번호> [서버]
// 결과: test/20261126/fitloss/verify/run_<번호>.txt (표준 출력과 같은 내용)
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
const runId = Number(process.argv[2]);
const origin = process.argv[3] ?? "http://127.0.0.1:18081";
const lines = [];
const print = console.log.bind(console);
console.log = (...parts) => { lines.push(parts.join(" ")); print(...parts); };
const R = new URL("../../../packages/dualcontext_domain/dist/server", import.meta.url).href;
const d = await import(`${R}/index.js`);
const { splitUnits, shrinkUnits } = await import(`${R}/fit/units/index.js`);
const { queryTerms, touches } = await import(`${R}/fit/keys/index.js`);
const require = createRequire(new URL("../../../packages/tokenizer/package.json", import.meta.url));
const { Tokenizer } = require("@huggingface/tokenizers");
const snap = `${homedir()}/.cache/huggingface/hub/models--Qwen--Qwen3.5-0.8B/snapshots`;
const o = new Tokenizer(JSON.parse(readFileSync(`${snap}/${readdirSync(snap)[0]}/tokenizer.json`, "utf8")), {});
const count = (t) => (t === "" ? 0 : o.encode(t, { add_special_tokens: false }).ids.length);
const get = async (path) => (await fetch(`${origin}/api/admin${path}`)).json();
const run = await get(`/runs/${runId}`);
const [c] = (await get(`/runs/${runId}/nodes/fit`)).fitCalls;
const out = c.response.trim(), orig = run.budget.original, q = run.query, cap = 1500;
const input = c.prompt.split("<<<자료\n")[1].split("\n자료>>>")[0];
// 1. 재현
const rep = await d.fitText({ text: orig, cap, query: q, frames: d.frameTexts?.() }, { count, compress: async () => out });
console.log("replay", rep.method, rep.attempts, JSON.stringify(rep.priority), rep.after, "same as stored:", rep.text === run.context);
const cleaned = d.cleanText(orig, d.frameTexts?.());
console.log("tokens orig", count(orig), "cleaned", count(cleaned), "input", count(input), "cleaned==input", cleaned.replace(/[<>]{3,}/g,"") === input, "model out", count(out), "chars", out.length);
// 2. 질의 낱말
const terms = queryTerms(q); console.log("terms", terms.join(" | "));
const units = shrinkUnits(splitUnits(cleaned), cap / 4, count);
const body = units.filter((u) => u.level === 0);
console.log("body units", body.length, "touching", body.filter((u) => touches(u.text, terms)).length);
for (const t of terms) console.log("  term", t, body.filter((u) => touches(u.text, [t])).length);
const score = (u) => { const k = [...d.keysOf(u.text)]; return (touches(u.text, terms) ? 4 : 0) + (k.some((x) => x.startsWith("[R")) ? 2 : 0) + (k.length ? 1 : 0); };
const dist = {}; for (const u of body) dist[score(u)] = (dist[score(u)] ?? 0) + 1; console.log("score dist", JSON.stringify(dist));
const chosenPos = body.map((u, i) => [i, u]).filter(([, u]) => run.context.includes(u.text)).map(([i]) => i); console.log("chosen body positions", chosenPos.join(","));
// 3. 핵심 낱말
for (const w of ["임차권등기", "내용증명", "지급명령", "전입신고", "대항력"]) console.log("word", w, "orig", orig.split(w).length - 1, "cut", run.context.split(w).length - 1, "model", out.split(w).length - 1);
// 4. 중복(점수·공백·머리글 # 무시)
const norm = (t) => t.replace(/\((?:질의와의 유사도 [\d.]+|질의에 적힌 표기와 일치)\)/g, "").replace(/\s+/g, "");
const dup = (list) => { const seen = new Set(); let n = 0, tok = 0; for (const u of list.filter((x) => x.level === 0)) { const k = norm(u.text); if (seen.has(k)) { n++; tok += count(u.text); } else seen.add(k); } return [n, tok]; };
console.log("dup in cleaned (units, tokens)", dup(splitUnits(cleaned)), "dup in cut", dup(splitUnits(run.context)));
const deduped = (() => { const seen = new Set(); return splitUnits(cleaned).filter((u) => { if (u.level) return true; const k = norm(u.text); if (seen.has(k)) return false; seen.add(k); return true; }).map((u) => u.text).join("\n\n"); })();
const cut2 = d.cutToFit(deduped, cap, q, count); const pr = [...d.sourceKeys(orig, q).priority]; const kept = (t) => { const k = d.keysOf(t); return pr.filter((x) => k.has(x)).length; };
console.log("dedupe: tokens", count(deduped), "cut kept", kept(cut2), "임차권등기", cut2.split("임차권등기").length - 1);
// 5. 80% 의 비용: 단락 탐욕 덮기
let have = new Set(), used = 0, atCap = 0; const rest = new Set(units.map((_, i) => i).filter((i) => units[i].level === 0));
const need = Math.ceil(0.8 * pr.length);
while (have.size < need && rest.size) { let best, br = 0; for (const i of rest) { const k = d.keysOf(units[i].text); const gain = pr.filter((x) => k.has(x) && !have.has(x)).length; const r = gain / (count(units[i].text) + 1); if (r > br) { br = r; best = i; } } if (best === undefined) break; rest.delete(best); used += count(units[best].text) + 1; const k = d.keysOf(units[best].text); for (const x of pr) if (k.has(x)) have.add(x); if (used <= cap) atCap = have.size; }
console.log("greedy cover: need", need, "reached", have.size, "tokens", used, "keys within cap", atCap);
console.log("source labels only, tokens to list priority keys", count(pr.join(" ")));
const list = (t) => pr.filter((x) => d.keysOf(t).has(x)).join(" ");
console.log("priority", pr.length, "source labels", pr.filter((x) => x.startsWith("[R")).length, "::", pr.join(" "));
console.log("model kept", list(out), "| cut kept", list(run.context));
// 6. 숫자 표기의 출처 문맥
for (const k of pr.filter((x) => /^\d|^L/.test(x))) { const u = body.find((x) => d.keysOf(x.text).has(k)); const i = Math.max(0, u.text.indexOf(k)); console.log(k, "::", u.text.slice(Math.max(0, i - 40), i + 40).replace(/\n/g, " ")); }
// 7. 반사실: 출처 번호를 표기에서 빼면 두 후보가 남긴 수(제품 코드는 고치지 않는다)
const plain = pr.filter((x) => !x.startsWith("[R")); const left = (t) => plain.filter((x) => d.keysOf(t).has(x));
console.log("without source labels: total", plain.length, "model", left(out).join(" "), "cut", left(run.context).join(" "));
console.log("model response:\n" + out);
console.log("tail of item 4 source:", (() => { const i = input.indexOf("접수 메"); return JSON.stringify(input.slice(i - 40, i + 60)); })());
mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
writeFileSync(new URL(`./verify/run_${runId}.txt`, import.meta.url), lines.join("\n") + "\n");
