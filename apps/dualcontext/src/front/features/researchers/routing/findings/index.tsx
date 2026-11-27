import { useState } from "react";
import type { FindingStatus } from "dualcontext_domain/common";
import { Button } from "../../../../components/ui/button";
import { Select, Textarea } from "../../../../components/ui/input";
import type { Texts } from "../../../../i18n";
import { useModel } from "../kit/use-model";
import { Section, StatusLine } from "../section/index";
import type { RoutingStore } from "../store/index";
import { countOpen } from "./model";
import { RSC } from "./resource";

const statusText: Record<FindingStatus, RSC> = {
  open: RSC.RESEARCHERS_ROUTING_FINDINGS_STATUS_OPEN_TEXT,
  applied: RSC.RESEARCHERS_ROUTING_FINDINGS_STATUS_APPLIED_TEXT,
  disproved: RSC.RESEARCHERS_ROUTING_FINDINGS_STATUS_DISPROVED_TEXT
};
/** 작성 화면에서 올린 기록의 작성 주체(에이전트 세션 · 스크립트는 API 로 자기 이름을 단다). */
const authorName = "admin-ui";

/** 분석 기록: 이 조사원의 기록(관측 · 근거 · 상태). 설명을 자동으로 바꾸지 않는 자료이며, 상태(열림 · 반영 · 반증)만 고친다. */
export function FindingsSection({ store, t }: { store: RoutingStore; t: Texts }) {
  const { items, status, writeFailed } = useModel(store.findings).value;
  // 새 기록 입력. 수명: 이 컴포넌트.
  const [observation, setObservation] = useState("");
  return (
    <Section name="findings" title={t[RSC.RESEARCHERS_ROUTING_FINDINGS_HEADING_TEXT]} hint={t[RSC.RESEARCHERS_ROUTING_FINDINGS_HINT_MESSAGE]}>
      <StatusLine status={status} testId="routing-findings" t={t} />
      {status === "done" && <p data-testid="routing-findings-open" data-open={countOpen(items)} className="text-sm text-muted">{t[RSC.RESEARCHERS_ROUTING_FINDINGS_OPEN_LABEL]}: <span className="font-mono">{countOpen(items)}</span></p>}
      {status === "done" && items.length === 0 && <p data-testid="routing-findings-empty" className="text-sm text-muted">{t[RSC.RESEARCHERS_ROUTING_FINDINGS_EMPTY_MESSAGE]}</p>}
      {items.length > 0 && (
        <ul aria-label={t[RSC.RESEARCHERS_ROUTING_FINDINGS_LIST_LABEL]} className="grid gap-1">
          {items.map((finding) => (
            <li key={finding.id} data-testid="routing-finding" data-status={finding.status} className="grid gap-1 rounded-md border border-line p-2 text-sm">
              <blockquote className="whitespace-pre-wrap">{finding.observation}</blockquote>
              <span className="text-muted">{t[RSC.RESEARCHERS_ROUTING_FINDINGS_AUTHOR_LABEL]}: {finding.author} · {finding.updatedAt.slice(0, 16).replace("T", " ")}</span>
              {(finding.evidence.runIds.length > 0 || finding.evidence.reports.length > 0 || finding.evidence.queries.length > 0) && (
                <details>
                  <summary className="cursor-pointer text-muted">{t[RSC.RESEARCHERS_ROUTING_FINDINGS_EVIDENCE_LABEL]}</summary>
                  <ul className="mt-1 grid gap-0.5 font-mono text-muted">
                    {finding.evidence.runIds.map((id) => <li key={`run-${id}`}>#{id}</li>)}
                    {finding.evidence.reports.map((report) => <li key={`report-${report}`}>{report}</li>)}
                    {finding.evidence.queries.map((query, index) => <li key={`query-${index}`} className="font-sans">{query}</li>)}
                  </ul>
                </details>
              )}
              <label className="flex max-w-xs items-center gap-2 text-muted">
                {t[RSC.RESEARCHERS_ROUTING_FINDINGS_STATUS_LABEL]}
                <Select data-testid="routing-finding-status" className="w-auto" value={finding.status} onChange={(e) => void store.findings.setStatus(finding.id, e.target.value as FindingStatus)}>
                  {(Object.keys(statusText) as FindingStatus[]).map((value) => <option key={value} value={value}>{t[statusText[value]]}</option>)}
                </Select>
              </label>
            </li>
          ))}
        </ul>
      )}
      <label className="grid gap-1 text-sm text-muted">
        {t[RSC.RESEARCHERS_ROUTING_FINDINGS_NEW_LABEL]}
        <Textarea data-testid="routing-finding-new" className="min-h-16 font-sans" value={observation} onChange={(e) => setObservation(e.target.value)} />
      </label>
      <div>
        <Button type="button" variant="outline" size="sm" data-testid="routing-finding-add" disabled={observation.trim() === ""} onClick={() => void store.findings.add(observation, authorName).then((ok) => ok && setObservation(""))}>
          {t[RSC.RESEARCHERS_ROUTING_FINDINGS_ADD_BUTTON]}
        </Button>
      </div>
      {writeFailed && <p role="alert" data-testid="routing-findings-write-failed" className="text-sm text-danger">{t[RSC.RESEARCHERS_ROUTING_FINDINGS_WRITE_FAILED_ALERT]}</p>}
    </Section>
  );
}
