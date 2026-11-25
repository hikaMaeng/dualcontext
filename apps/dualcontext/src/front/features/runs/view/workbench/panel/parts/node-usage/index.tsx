import type { RunUsage } from "dualcontext_domain/common";
import { formatCount } from "../../../../../../../components/token-usage/format";
import { RSC } from "../../../../../../../components/token-usage/resource";
import { StageTable } from "../../../../../../../components/token-usage/table";
import { UsageTotals } from "../../../../../../../components/token-usage/totals";
import type { Texts } from "../../../../../../../i18n";
import { entriesOf, graphNodeKey } from "../../../model/usage";
import { Section } from "../section";

/** 이 노드가 쓴 토큰(합계 · 단계별), 만든 컨텍스트의 크기, 건넨 자료의 크기. 기록이 없는 노드(옛 실행 포함)에는 아무것도 그리지 않는다. */
export function NodeUsage({ usage, nodeId, t }: { usage: RunUsage | null | undefined; nodeId: string; t: Texts }) {
  const entries = entriesOf(usage, nodeId);
  const context = usage?.contexts[nodeId];
  const materials = (usage?.materials ?? []).filter((entry) => graphNodeKey(entry.node) === nodeId);
  if (entries.length === 0 && !context) return null;
  return (
    <Section title={t[RSC.TOKENS_HEADING]} testId="run-node-usage">
      {entries.length > 0 && <UsageTotals entries={entries} testId="run-node-usage-totals" t={t} />}
      {context && (
        <p data-testid="run-node-usage-context" data-tokens={context.tokens}>
          <span className="text-muted">{t[RSC.TOKENS_NODECONTEXT_LABEL]}: </span>
          <span className="font-semibold tabular-nums">{formatCount(context.tokens)}</span> {t[RSC.TOKENS_SIZE_LABEL]} · {formatCount(context.chars)} {t[RSC.TOKENS_CHARS_TEXT]}
        </p>
      )}
      {entries.length > 0 && <StageTable entries={entries} testId="run-node-usage-stages" label={t[RSC.TOKENS_BYSTAGE_HEADING]} t={t} />}
      {materials.length > 0 && (
        <ul aria-label={t[RSC.TOKENS_MATERIALS_HEADING]} data-testid="run-node-usage-materials" className="grid gap-0.5 text-xs text-muted">
          <li className="font-semibold">{t[RSC.TOKENS_MATERIALS_HEADING]}</li>
          {materials.map((entry) => (
            <li key={entry.researcher}>{entry.researcher} · {t[RSC.TOKENS_COUNT_LABEL]} {formatCount(entry.count)} · {formatCount(entry.tokens)} {t[RSC.TOKENS_SIZE_LABEL]}</li>
          ))}
        </ul>
      )}
    </Section>
  );
}
