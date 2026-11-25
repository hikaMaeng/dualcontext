import { groupUsage } from "dualcontext_domain/common";
import { flow, formatCount } from "../../../../../components/token-usage/format";
import { RSC } from "../../../../../components/token-usage/resource";
import { StageTable, UsageTable } from "../../../../../components/token-usage/table";
import { UsageTotals } from "../../../../../components/token-usage/totals";
import type { Texts } from "../../../../../i18n";
import type { RunDetail } from "../../../../../lib/run";
import { nodeText } from "../../workbench/canvas/labels";
import { buildRunGraph, nodeOf } from "../../workbench/model";
import { graphNodeKey } from "../../workbench/model/usage";

/**
 * 실행 전체의 토큰: 최종 컨텍스트 크기와 합계는 늘 보이고, 소비 구조(단계별 · 노드별 → 단계 · 조사원별)는 펼쳐 본다.
 * 장부가 없는 실행(계측 전)은 안내 한 줄이다.
 */
export function RunTokens({ detail, t }: { detail: RunDetail; t: Texts }) {
  const usage = detail.usage;
  if (!usage) return <p data-testid="run-tokens-empty" className="text-sm text-muted">{t[RSC.TOKENS_EMPTY_MESSAGE]}</p>;
  const graph = buildRunGraph(detail);
  const nodeName = (id: string) => {
    const node = nodeOf(graph, id);
    if (!node) return id;
    const text = nodeText(node, t, detail.query);
    return node.kind === "answer" || node.kind === "evaluate" ? `${text.title} · ${text.sub}` : text.title;
  };
  const byNode = groupUsage(usage.entries, (entry) => graphNodeKey(entry.node));
  const researchers = groupUsage(usage.entries.filter((entry) => entry.researcher !== undefined), (entry) => entry.researcher as string);
  return (
    <section aria-label={t[RSC.TOKENS_HEADING]} data-testid="run-tokens" className="grid gap-2 rounded-md border border-line p-3">
      <h3 className="text-sm font-semibold">{t[RSC.TOKENS_HEADING]}</h3>
      <p data-testid="run-tokens-context" data-tokens={usage.context?.tokens ?? ""} className="text-sm">
        <span className="text-muted">{t[RSC.TOKENS_CONTEXT_LABEL]}: </span>
        {usage.context ? (
          <><span className="text-base font-semibold tabular-nums">{formatCount(usage.context.tokens)}</span> {t[RSC.TOKENS_SIZE_LABEL]} · {formatCount(usage.context.chars)} {t[RSC.TOKENS_CHARS_TEXT]}</>
        ) : (
          <span>{t[RSC.TOKENS_PENDING_TEXT]}</span>
        )}
      </p>
      <UsageTotals entries={usage.entries} testId="run-tokens-totals" t={t} />
      <p className="text-xs text-muted">{t[RSC.TOKENS_ESTIMATE_MESSAGE]} {t[RSC.TOKENS_TOKENIZER_LABEL]}: {usage.tokenizer}</p>
      <details data-testid="run-tokens-stage-section">
        <summary className="cursor-pointer text-sm font-semibold text-muted">{t[RSC.TOKENS_BYSTAGE_HEADING]}</summary>
        <StageTable entries={usage.entries} testId="run-tokens-stages" label={t[RSC.TOKENS_BYSTAGE_HEADING]} t={t} />
      </details>
      <details data-testid="run-tokens-node-section">
        <summary className="cursor-pointer text-sm font-semibold text-muted">{t[RSC.TOKENS_BYNODE_HEADING]}</summary>
        <ul data-testid="run-tokens-nodes" className="grid gap-1 pt-1">
          {byNode.map((group) => (
            <li key={group.key} data-testid="run-tokens-node" data-node={group.key} data-input={group.input} data-output={group.output} className="rounded border border-line">
              <details>
                <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 px-2 py-1 text-xs">
                  <span className="min-w-0 flex-1 break-words">{nodeName(group.key)}</span>
                  <span className="tabular-nums">{flow(group.input, group.output)}</span>
                  {usage.contexts[group.key] && <span className="text-muted">{t[RSC.TOKENS_NODECONTEXT_LABEL]} {formatCount(usage.contexts[group.key].tokens)}</span>}
                </summary>
                <StageTable entries={usage.entries.filter((entry) => graphNodeKey(entry.node) === group.key)} testId="run-tokens-node-stages" label={nodeName(group.key)} t={t} />
              </details>
            </li>
          ))}
        </ul>
      </details>
      {researchers.length > 0 && (
        <details data-testid="run-tokens-researcher-section">
          <summary className="cursor-pointer text-sm font-semibold text-muted">{t[RSC.TOKENS_BYRESEARCHER_HEADING]}</summary>
          <UsageTable rows={researchers} labelOf={(key) => key} label={t[RSC.TOKENS_BYRESEARCHER_HEADING]} testId="run-tokens-researchers" t={t} />
          <ul aria-label={t[RSC.TOKENS_MATERIALS_HEADING]} data-testid="run-tokens-materials" className="grid gap-0.5 pt-1 text-xs text-muted">
            <li className="font-semibold">{t[RSC.TOKENS_MATERIALS_HEADING]}</li>
            {usage.materials.map((entry) => (
              <li key={`${entry.node}/${entry.researcher}`}>{nodeName(entry.node)} · {entry.researcher} · {t[RSC.TOKENS_COUNT_LABEL]} {formatCount(entry.count)} · {formatCount(entry.tokens)} {t[RSC.TOKENS_SIZE_LABEL]}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
