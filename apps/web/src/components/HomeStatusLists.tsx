import { ChevronRight, ShieldAlert } from "lucide-react";
import { HOME_IDLE } from "../utils/firstRun.ts";
import { useEffect, useState } from "react";
import type { AgentAlert, ThreadRecord, WorkspaceWithMeta } from "../types.ts";
import type { StatusQueues } from "../utils/needsYou.ts";
import type { SidebarRow } from "../utils/sidebarGroups.ts";
import { rowMeta, StateGlyph } from "./SidebarThreadList.tsx";

interface HomeStatusListsProps {
  queues: StatusQueues;
  workspaces: readonly WorkspaceWithMeta[];
  onOpenThread: (thread: ThreadRecord) => void;
  /** Hub-wide alarms from the agents (the Claude `--bare` alarm; ADR 0051). They need Luka too. */
  alerts?: readonly AgentAlert[];
}

/**
 * Home's first answer to "what needs me, what's running" (ADR 0048 B2, report 5.6): the
 * same rows as the sidebar's Needs you and Running, with the project and the detail on a
 * second line. Each list is hidden while empty; with both empty, one line says nothing is running.
 */
export function HomeStatusLists({ queues, workspaces, onOpenThread, alerts = [] }: HomeStatusListsProps) {
  const [now, setNow] = useState(() => Date.now());
  const live = queues.running.length > 0;
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), live ? 1000 : 30_000);
    return () => window.clearInterval(id);
  }, [live]);
  // Nothing waiting or running: say so in one calm line (report 5.6, ADR 0048 B5).
  if (queues.needsYou.length === 0 && queues.running.length === 0 && alerts.length === 0) {
    return (
      <p data-craft="home-idle" className="px-1 text-ui text-fg-3">
        {HOME_IDLE}
      </p>
    );
  }
  const projectName = (id: string) => workspaces.find((w) => w.id === id)?.name ?? "";

  const list = (key: "needs" | "running", title: string, rows: SidebarRow[]) =>
    rows.length === 0 ? null : (
      <section aria-labelledby={`home-${key}`} data-craft={`home-${key}`}>
        <h2 id={`home-${key}`} className="mb-2 flex items-center gap-1.5 px-1 text-ui font-semibold text-fg">
          {title}
          <span className={`font-mono text-meta tabular-nums ${key === "needs" ? "text-attention" : "text-fg-3"}`}>
            <span aria-hidden>· </span>
            {rows.length}
          </span>
        </h2>
        <ul className="overflow-hidden rounded-lg bg-surface-raised hairline">
          {rows.map((row) => {
            const meta = rowMeta(row, now);
            const detail = [projectName(row.thread.workspaceId), row.line, meta].filter(Boolean).join(" · ");
            return (
              <li key={row.thread.id} className="border-b border-hairline last:border-b-0">
                <button
                  type="button"
                  onClick={() => onOpenThread(row.thread)}
                  className="flex min-h-[var(--tap-min)] w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-surface-hover"
                >
                  <StateGlyph state={row.state} />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-ui ${row.state === "needs-you" ? "font-semibold text-fg" : "text-fg"}`}>
                      {row.thread.title}
                    </span>
                    <span className="block truncate text-meta text-fg-3" title={detail}>
                      {detail}
                    </span>
                  </span>
                  <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-fg-3" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );

  return (
    <div className="space-y-6">
      {alerts.length > 0 && (
        <section aria-label="Hub alarms" data-craft="home-alerts">
          <ul className="overflow-hidden rounded-lg bg-surface-raised hairline">
            {alerts.map((alert) => (
              <li key={alert.id} className="flex items-start gap-3 border-b border-hairline px-3 py-2 last:border-b-0">
                <ShieldAlert aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${alert.level === "error" ? "text-danger-fg" : "text-attention"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-ui font-semibold text-fg">{alert.title}</span>
                  <span className="block text-meta text-fg-3">{alert.line}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {list("needs", "Needs you", queues.needsYou)}
      {list("running", "Running", queues.running)}
    </div>
  );
}
