import { randomProse, seeded } from "F:/dev/dualcontext/.claude/worktrees/dataset-routing/packages/chunking/src/testing/index.ts";
import { sentenceBoundaries } from "F:/dev/dualcontext/.claude/worktrees/dataset-routing/packages/chunking/src/sentence/index.ts";
import { findAtoms } from "F:/dev/dualcontext/.claude/worktrees/dataset-routing/packages/chunking/src/structure/index.ts";

// 생성기의 실제 문장 시작과 분할기 경계를 비교: 가짜 경계(EXTRA)와 놓친 경계(MISS).
let extra = 0;
let miss = 0;
for (let seed = 1; seed <= 300; seed++) {
  for (const fold of [0, 48, 60, 80]) {
    const { text, starts } = randomProse(seed, 10, fold);
    const b = sentenceBoundaries(text, 0, text.length, findAtoms(text, 0, text.length)).map((x) => x.at);
    const set = new Set(starts);
    const bs = new Set(b);
    for (const p of b) if (!set.has(p)) { extra++; if (extra <= 8) console.log("EXTRA", fold, JSON.stringify(text.slice(p - 50, p)), "|", JSON.stringify(text.slice(p, p + 20))); }
    for (const p of starts) if (p > 0 && !bs.has(p)) { miss++; if (miss <= 8) console.log("MISS", fold, JSON.stringify(text.slice(p - 50, p)), "|", JSON.stringify(text.slice(p, p + 20))); }
  }
}
console.log({ extra, miss });
