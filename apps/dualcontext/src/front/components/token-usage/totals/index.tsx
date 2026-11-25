import { sumTally, type UsageEntry } from "dualcontext_domain/common";
import type { Texts } from "../../../i18n";
import { formatCount } from "../format";
import { RSC } from "../resource";

/** 합계 한 줄: 채팅 입력 · 출력(그중 추론) · 임베딩 입력 · 요청(실패) · 서버 보고 비율. */
export function UsageTotals({ entries, testId, t }: { entries: UsageEntry[]; testId: string; t: Texts }) {
  const chat = sumTally(entries.filter((entry) => entry.kind === "chat"));
  const embedding = sumTally(entries.filter((entry) => entry.kind === "embedding"));
  const all = sumTally(entries);
  const cell = (label: string, value: string, key: string) => (
    <div className="flex items-baseline gap-1">
      <dt className="text-muted">{label}</dt>
      <dd data-testid={`${testId}-${key}`} className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
  return (
    <dl data-testid={testId} className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {cell(`${t[RSC.TOKENS_CHAT_LABEL]} ${t[RSC.TOKENS_INPUT_LABEL]}`, formatCount(chat.input), "chat-input")}
      {cell(`${t[RSC.TOKENS_CHAT_LABEL]} ${t[RSC.TOKENS_OUTPUT_LABEL]}`, formatCount(chat.output), "chat-output")}
      {cell(t[RSC.TOKENS_REASONING_LABEL], formatCount(chat.reasoning), "reasoning")}
      {cell(`${t[RSC.TOKENS_EMBEDDING_LABEL]} ${t[RSC.TOKENS_INPUT_LABEL]}`, formatCount(embedding.input), "embedding-input")}
      {cell(t[RSC.TOKENS_CALLS_LABEL], formatCount(all.calls), "calls")}
      {all.failed > 0 && cell(t[RSC.TOKENS_FAILED_LABEL], formatCount(all.failed), "failed")}
      {cell(t[RSC.TOKENS_MEASURED_LABEL], `${formatCount(all.measured)}/${formatCount(all.calls)}`, "measured")}
    </dl>
  );
}
