import { useState } from "react";
import type { EmbeddingDropReason, RoutingCheckRow, RoutingFunnel } from "dualcontext_domain/common";
import { Select } from "../../../../../components/ui/input";
import type { Texts } from "../../../../../i18n";
import { expectText, purposeText } from "../../section/index";
import { collectFigures, embeddingFigures, filterRows, gapToTop, llmFigures, rowKey, type RowFilter } from "../model";
import { RSC } from "../resource";

const reasonText: Record<EmbeddingDropReason, RSC> = {
  "below-min-score": RSC.RESEARCHERS_ROUTING_FUNNEL_REASON_BELOW_MIN_SCORE_TEXT,
  margin: RSC.RESEARCHERS_ROUTING_FUNNEL_REASON_MARGIN_TEXT,
  "top-k": RSC.RESEARCHERS_ROUTING_FUNNEL_REASON_TOP_K_TEXT,
  "not-candidate": RSC.RESEARCHERS_ROUTING_FUNNEL_REASON_NOT_CANDIDATE_TEXT,
  "individual-router": RSC.RESEARCHERS_ROUTING_FUNNEL_REASON_INDIVIDUAL_ROUTER_TEXT
};
const filters: { value: RowFilter; text: RSC | "tune" | "verify" }[] = [
  { value: "all", text: RSC.RESEARCHERS_ROUTING_FUNNEL_FILTER_ALL_TEXT },
  { value: "wrong", text: RSC.RESEARCHERS_ROUTING_FUNNEL_FILTER_WRONG_TEXT },
  { value: "split", text: RSC.RESEARCHERS_ROUTING_FUNNEL_FILTER_SPLIT_TEXT },
  { value: "tune", text: "tune" },
  { value: "verify", text: "verify" }
];

function EmbeddingCell({ embedding, t }: { embedding: RoutingFunnel["embedding"]; t: Texts }) {
  if (!embedding) return <span className="text-muted">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_NOTRUN_TEXT]}</span>;
  const gap = gapToTop(embedding);
  return (
    <div className="grid gap-0.5" data-passed={embedding.passed} data-reason={embedding.reason ?? ""}>
      <span className="font-mono">{embeddingFigures(embedding)}</span>
      <span className={embedding.passed ? "text-fg" : "text-danger"}>{embedding.passed ? t[RSC.RESEARCHERS_ROUTING_FUNNEL_PASSED_TEXT] : embedding.reason ? t[reasonText[embedding.reason]] : "-"}</span>
      {gap !== null && gap > 0 && <span className="text-muted">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_GAP_LABEL]}: <span className="font-mono">{gap}</span></span>}
      {embedding.competitors.length > 0 && (
        <span className="text-muted">{embedding.competitors.map((c) => `${c.name} ${c.score.toFixed(3)}`).join(", ")}</span>
      )}
    </div>
  );
}

/**
 * 깔때기 표: 질의마다 후보 → 임베딩(점수 · 순위 · 기준값 · 마진 · topK 중 탈락 이유) → LLM(선택/반복, 갈림) → 수집(자료 수 · 최고 점수).
 * 임베딩 자동 재계산과 점검 작업이 같은 표를 쓴다.
 */
export function FunnelTable({ rows, testId, t }: { rows: RoutingCheckRow[]; testId: string; t: Texts }) {
  const [filter, setFilter] = useState<RowFilter>("all");
  const shown = filterRows(rows, filter);
  return (
    <div className="grid gap-2">
      <label className="flex max-w-xs items-center gap-2 text-sm text-muted">
        {t[RSC.RESEARCHERS_ROUTING_FUNNEL_FILTER_LABEL]}
        <Select data-testid={`${testId}-filter`} value={filter} onChange={(e) => setFilter(e.target.value as RowFilter)}>
          {filters.map((entry) => (
            <option key={entry.value} value={entry.value}>{entry.text === "tune" || entry.text === "verify" ? t[purposeText[entry.text]] : t[entry.text]}</option>
          ))}
        </Select>
      </label>
      <div className="overflow-x-auto">
        <table data-testid={testId} aria-label={t[RSC.RESEARCHERS_ROUTING_FUNNEL_TABLE_LABEL]} className="w-full min-w-[48rem] text-left text-sm">
          <thead className="text-muted">
            <tr>
              <th scope="col" className="p-1">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_COL_QUERY_TEXT]}</th>
              <th scope="col" className="p-1">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_COL_EXPECT_TEXT]}</th>
              <th scope="col" className="p-1">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_COL_EMBEDDING_TEXT]}</th>
              <th scope="col" className="p-1">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_COL_LLM_TEXT]}</th>
              <th scope="col" className="p-1">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_COL_COLLECT_TEXT]}</th>
              <th scope="col" className="p-1">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_COL_RESULT_TEXT]}</th>
              <th scope="col" className="p-1">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_COL_OTHERS_TEXT]}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => (
              <tr key={rowKey(row, index)} data-testid={`${testId}-row`} data-correct={row.correct} data-selected={row.selected} data-purpose={row.query.purpose} className="border-t border-line align-top">
                <td className="p-1">
                  <span className="block">{row.query.text}</span>
                  <span className="text-muted">{row.group} · {row.router} · {row.funnel.candidates}</span>
                </td>
                <td className="p-1">{t[expectText[row.query.expect]]} · {t[purposeText[row.query.purpose]]}</td>
                <td className="p-1"><EmbeddingCell embedding={row.funnel.embedding} t={t} /></td>
                <td className="p-1">
                  {row.funnel.llm ? (
                    <span data-split={row.funnel.llm.split} className="font-mono">
                      {llmFigures(row.funnel.llm)}{row.funnel.llm.split && <span className="ms-1 font-sans text-danger">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_SPLIT_TEXT]}</span>}
                    </span>
                  ) : <span className="text-muted">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_NOTRUN_TEXT]}</span>}
                </td>
                <td className="p-1">
                  {row.funnel.collect ? <span className="font-mono">{collectFigures(row.funnel.collect)}</span> : <span className="text-muted">{t[RSC.RESEARCHERS_ROUTING_FUNNEL_NOTRUN_TEXT]}</span>}
                </td>
                <td className={row.correct ? "p-1" : "p-1 text-danger"}>{row.correct ? t[RSC.RESEARCHERS_ROUTING_FUNNEL_CORRECT_TEXT] : t[RSC.RESEARCHERS_ROUTING_FUNNEL_WRONG_TEXT]}</td>
                <td className="p-1 text-muted">{row.selectedOthers.join(", ") || "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
