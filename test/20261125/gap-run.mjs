// 배포 서버에서 계획 실행을 돌려 빈틈 판정을 확인한다. 사용: node test/20261125/gap-run.mjs <이름> <gapCheck> <질의>
// 결과: test/20261125/verify/gap-run_<이름>.json (실행 상세의 아이템 판정 · build 단계 · 아이템 노드의 호출 목적과 자료 수)
import { mkdirSync, writeFileSync } from "node:fs";

const base = `${process.env.GAP_BASE ?? "http://127.0.0.1:18081"}/api/admin`;
const [name, gapCheck, query] = process.argv.slice(2);
const json = async (path, init) => {
  const response = await fetch(base + path, { ...init, signal: AbortSignal.timeout(60_000) });
  const body = await response.json();
  if (!response.ok) throw new Error(`${response.status} ${JSON.stringify(body)}`);
  return body;
};
const plan = { gapCheck, maxLevels: 2, maxNeedsPerItem: 2, maxItems: 5 };
const started = Date.now();
const { runId } = await json("/augment", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query, mode: "decompose", plan }) });
console.log("runId", runId);
let run;
for (;;) {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  run = await json(`/runs/${runId}`).catch((error) => (console.log(String(error)), null));
  if (run && run.status !== "running") break;
  if (Date.now() - started > 2_700_000) throw new Error("45분 초과");
}
const items = [];
for (const item of run.plan?.items ?? []) {
  const node = await json(`/runs/${runId}/nodes/${encodeURIComponent(`item:${item.id}`)}`).catch(() => null);
  const calls = (list) => (list ?? []).map((call) => ({ purpose: call.purpose ?? "route-collect-write", ms: call.ms, error: call.error }));
  items.push({
    id: item.id, name: item.name, needs: item.needs, top: item.top, status: item.status, ms: item.ms,
    contextChars: item.context.length, pairs: item.pairs.length, assessment: item.assessment ?? null,
    node: node && { calls: calls(node.calls), assessCalls: calls(node.assessCalls), synthesizeCalls: calls(node.synthesizeCalls), augment: node.augment ? { researchers: [...new Set(node.augment.pairs.map((pair) => pair.researcher))] } : null, error: node.error ?? null }
  });
}
const record = {
  at: new Date().toISOString(), runId, query, override: plan, status: run.status, error: run.error, elapsedMs: Date.now() - started,
  settingsGapCheck: run.settings?.plan?.gapCheck, limits: run.plan?.limits, stop: run.plan?.stop, contextChars: run.context?.length,
  runPairs: run.pairs.length, buildSteps: (run.plan?.steps ?? []).filter((step) => step.kind === "build"), items
};
mkdirSync(new URL("./verify/", import.meta.url), { recursive: true });
writeFileSync(new URL(`./verify/gap-run_${name}.json`, import.meta.url), JSON.stringify(record, null, 2));
console.log(run.status, record.stop, record.elapsedMs, items.map((item) => `${item.id}:${item.assessment?.reason ?? "-"}/${item.assessment?.outcome ?? "-"}`).join(" "));
