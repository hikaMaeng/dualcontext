import type { UsageEntry, UsageGroup } from "dualcontext_domain/common";
import { groupUsage } from "dualcontext_domain/common";
import type { Texts } from "../../../i18n";
import { formatCount } from "../format";
import { RSC } from "../resource";
import { stageLabel } from "../stage";

/** 사용량 묶음의 표: 구분 · 입력 · 출력 · 요청(실패). 줄은 토큰이 많은 순으로 들어온다. */
export function UsageTable({ rows, labelOf, label, testId, t }: { rows: UsageGroup[]; labelOf: (key: string) => string; label: string; testId: string; t: Texts }) {
  const number = "px-2 py-1 text-end tabular-nums";
  return (
    <div className="overflow-x-auto">
      <table data-testid={testId} aria-label={label} className="w-full text-xs">
        <thead className="text-muted">
          <tr>
            <th scope="col" className="px-2 py-1 text-start font-semibold">{t[RSC.TOKENS_NAME_LABEL]}</th>
            <th scope="col" className={number}>{t[RSC.TOKENS_INPUT_LABEL]}</th>
            <th scope="col" className={number}>{t[RSC.TOKENS_OUTPUT_LABEL]}</th>
            <th scope="col" className={number}>{t[RSC.TOKENS_CALLS_LABEL]}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} data-testid="token-row" data-key={row.key} data-input={row.input} data-output={row.output} className="border-t border-line">
              <th scope="row" className="break-words px-2 py-1 text-start font-normal">{labelOf(row.key)}</th>
              <td className={number}>{formatCount(row.input)}</td>
              <td className={number}>{formatCount(row.output)}</td>
              <td className={number}>{formatCount(row.calls)}{row.failed > 0 && <span className="text-danger"> ({t[RSC.TOKENS_FAILED_LABEL]} {formatCount(row.failed)})</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 단계 × 종류(채팅 · 임베딩) × 조사원으로 묶은 표. 노드 하나 또는 실행 전체의 「어디에 썼는가」. */
export function StageTable({ entries, testId, label, t }: { entries: UsageEntry[]; testId: string; label: string; t: Texts }) {
  const rows = groupUsage(entries, (entry) => JSON.stringify([entry.stage, entry.kind, entry.researcher ?? ""]));
  const labelOf = (key: string) => {
    const [stage, kind, researcher] = JSON.parse(key) as [string, string, string];
    return [stageLabel(stage, t), kind === "embedding" ? t[RSC.TOKENS_EMBEDDING_LABEL] : "", researcher].filter((part) => part !== "").join(" · ");
  };
  return <UsageTable rows={rows} labelOf={labelOf} label={label} testId={testId} t={t} />;
}
