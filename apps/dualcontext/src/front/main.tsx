import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { Activity, FlaskConical, GitBranch, History, ListChecks, Network, PenLine, Search, Settings } from "lucide-react";
import { Button } from "./components/ui/button";
import { PlanView } from "./features/plan";
import { ProceduresView } from "./features/procedures";
import { ResearchersView } from "./features/researchers";
import { RouterView } from "./features/router";
import { RunsView } from "./features/runs";
import { SettingsView } from "./features/settings";
import { legacySettingsHash } from "./features/settings/route";
import { TryView } from "./features/try";
import { WritersView } from "./features/writers";
import { direction, resolveLanguage, texts } from "./i18n";
import { api } from "./lib/api";
import { RSC } from "./resource";
import "./styles.css";

const language = resolveLanguage();
const t = texts(language);

document.documentElement.lang = language;
document.documentElement.dir = direction(language);

type Page = "researchers" | "procedures" | "router" | "plan" | "writers" | "settings" | "try" | "runs";
type DatabaseStatus = { koreanConfig: boolean; koreanSample: string | null; project?: { id: string; name: string } };

const pages: { id: Page; label: string; icon: typeof Search }[] = [
  { id: "researchers", label: t[RSC.APP_NAV_RESEARCHERS_BUTTON], icon: Search },
  { id: "procedures", label: t[RSC.APP_NAV_PROCEDURES_BUTTON], icon: ListChecks },
  { id: "router", label: t[RSC.APP_NAV_ROUTER_BUTTON], icon: GitBranch },
  { id: "plan", label: t[RSC.APP_NAV_PLAN_BUTTON], icon: Network },
  { id: "writers", label: t[RSC.APP_NAV_WRITERS_BUTTON], icon: PenLine },
  { id: "settings", label: t[RSC.APP_NAV_SETTINGS_BUTTON], icon: Settings },
  { id: "try", label: t[RSC.APP_NAV_TRY_BUTTON], icon: FlaskConical },
  { id: "runs", label: t[RSC.APP_NAV_RUNS_BUTTON], icon: History }
];

// `#runs/227` 처럼 화면 안의 하위 경로가 붙은 해시도 첫 마디로 화면을 정한다(하위 경로는 그 화면이 해석한다).
// 옛 주소(`#aiserver`)는 기록을 남기지 않고 새 주소로 바꾼 뒤 읽는다.
const fromHash = (): Page => {
  const moved = legacySettingsHash(window.location.hash);
  if (moved) window.history.replaceState(null, "", moved);
  return pages.find((entry) => entry.id === window.location.hash.slice(1).split("/")[0])?.id ?? "researchers";
};

function App() {
  const [page, setPage] = useState<Page>(fromHash);
  const [status, setStatus] = useState<DatabaseStatus | "error" | null>(null);

  useEffect(() => {
    api<DatabaseStatus>("/status").then(setStatus).catch(() => setStatus("error"));
    const onHash = () => setPage(fromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <div className="flex min-h-screen bg-canvas text-fg">
      <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col gap-4 border-e border-line bg-sidebar p-3">
        <a className="px-2 pt-1 text-base font-semibold" href="/">{t[RSC.APP_BRAND_NAME_TEXT]}</a>
        {status && status !== "error" && status.project && (
          <div className="min-w-0 px-2 text-sm" data-testid="project-identity">
            <p className="text-xs text-muted">{t[RSC.APP_SHELL_PROJECT_TEXT]}</p>
            <p className="break-words font-medium">{status.project.name}</p>
            <p className="break-words text-xs text-muted" dir="ltr">{status.project.id}</p>
          </div>
        )}
        <nav aria-label={t[RSC.APP_SHELL_NAV_PRIMARY_LABEL]} className="grid gap-1">
          {pages.map(({ id, label, icon: Icon }) => (
            <Button key={id} variant="ghost" size="sm" aria-current={page === id ? "page" : undefined} onClick={() => { window.location.hash = id; }}>
              <Icon aria-hidden="true" className="h-4 w-4" />
              {label}
            </Button>
          ))}
        </nav>
        <div className="mt-auto grid gap-2 px-1">
          <p role="status" data-testid="service-state" className="text-xs leading-5 text-muted">
            {status === "error" || (status && !status.koreanConfig)
              ? t[RSC.APP_RUNTIME_ERROR_ALERT]
              : status
                ? `${t[RSC.APP_RUNTIME_READY_STATUS]} ${status.koreanSample ?? ""}`
                : ""}
          </p>
          <Button asChild variant="outline" size="sm">
            <a href="/health">
              <Activity aria-hidden="true" className="h-4 w-4" />
              {t[RSC.APP_SHELL_HEALTH_BUTTON]}
            </a>
          </Button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-8">
        {page === "researchers" && <ResearchersView t={t} />}
        {page === "procedures" && <ProceduresView t={t} />}
        {page === "router" && <RouterView t={t} />}
        {page === "plan" && <PlanView t={t} />}
        {page === "writers" && <WritersView t={t} />}
        {page === "settings" && <SettingsView t={t} />}
        {page === "try" && <TryView t={t} />}
        {page === "runs" && <RunsView t={t} />}
      </main>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
