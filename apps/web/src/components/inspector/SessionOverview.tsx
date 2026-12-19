import { ChevronRight, FileCode2, FileText, Image as ImageIcon, Paperclip } from "lucide-react";
import type { ReactNode } from "react";
import { getOutputContentUrl, outputAvailable } from "../../api.ts";
import { LineTotals } from "../LineTotals.tsx";
import type { RunOutputRecord } from "../../types.ts";
import type { InspectorDetailView } from "../../utils/inspectorPrefs.ts";
import { shortFileName } from "../../utils/fileScope.ts";
import type { ChangesSummary, ContextSummary, HealthSummary } from "../../utils/inspectorOverview.ts";

/**
 * The inspector's default view (ADR 0048 D2, report 5.4): four cards, each a live headline that
 * opens its drill-in. Cards keep their real height while loading; only the numbers shimmer.
 */
export function SessionOverview({
  changes,
  isRepo,
  outputs,
  context,
  health,
  onOpen
}: {
  /** Null while the first git status loads. */
  changes: ChangesSummary | null;
  isRepo: boolean;
  outputs: readonly RunOutputRecord[];
  context: ContextSummary;
  health: HealthSummary;
  onOpen: (view: InspectorDetailView) => void;
}) {
  // Two whole names read better than three cut ones; the count beside says how many (S27).
  const newest = outputs.slice(0, 2);
  const empty = changes?.files === 0 && /No changes$/.test(changes.line) && outputs.length === 0 && context.percent === null;
  return (
    <div data-craft="session-overview" className="space-y-2">
      {empty && (
        <p className="px-1 pb-1 text-meta leading-relaxed text-fg-3">
          Nothing yet. Changes, files and context from this thread appear here.
        </p>
      )}

      <Card
        view="changes"
        index={1}
        title="Changes"
        onOpen={onOpen}
        aside={
          changes === null ? (
            <Loading />
          ) : changes.counts ? (
            <span className="font-mono tabular-nums">
              <LineTotals additions={changes.additions} deletions={changes.deletions} partial={changes.partial} />
            </span>
          ) : null
        }
        line={!isRepo ? "Markdown only, no code changes" : changes === null ? " " : changes.line}
      />

      <Card
        view="files"
        index={2}
        title="Files"
        onOpen={onOpen}
        aside={outputs.length > 0 ? <span className="tabular-nums">{outputs.length}</span> : null}
        line={
          newest.length === 0 ? (
            "No files yet"
          ) : (
            <span className="flex min-w-0 items-center gap-2.5">
              {newest.map((o) => (
                <FileChip key={o.id} output={o} />
              ))}
            </span>
          )
        }
      />

      <Card
        view="context"
        index={3}
        title="Context"
        onOpen={onOpen}
        aside={
          context.percent === null ? null : (
            <span className="flex items-center gap-1.5 tabular-nums">
              {context.percent}%
              <Ring fraction={context.percent / 100} />
            </span>
          )
        }
        line={context.line}
      />

      <Card
        view="health"
        index={4}
        title="Health"
        onOpen={onOpen}
        aside={
          <span
            aria-hidden
            // Amber stays reserved for Needs you (ADR 0048 decision 9): a warning is a brighter grey.
            className={`dot ${health.tone === "error" ? "bg-danger" : health.tone === "warn" ? "bg-fg" : "bg-fg-3"}`}
          />
        }
        line={
          <span className={health.tone === "error" ? "text-danger-fg" : health.tone === "warn" || health.tone === "unknown" ? "text-fg-2" : undefined}>
            {health.line}
          </span>
        }
      />
    </div>
  );
}

function Card({
  view,
  index,
  title,
  aside,
  line,
  onOpen
}: {
  view: InspectorDetailView;
  index: number;
  title: string;
  aside: ReactNode;
  line: ReactNode;
  onOpen: (view: InspectorDetailView) => void;
}) {
  return (
    <button
      type="button"
      data-craft="overview-card"
      data-card={view}
      onClick={() => onOpen(view)}
      aria-keyshortcuts={`Alt+Meta+${index}`}
      className="group flex min-h-[64px] w-full flex-col gap-1 rounded-lg bg-surface-raised px-3.5 py-2.5 text-left transition-colors hover:bg-surface-hover"
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="text-ui font-semibold text-fg">{title}</span>
        <span className="text-meta text-fg-2">{aside}</span>
      </span>
      <span className="flex w-full min-w-0 items-center justify-between gap-2 text-meta text-fg-3">
        <span className="min-w-0 truncate">{line}</span>
        <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3 transition-colors group-hover:text-fg-2" />
      </span>
    </button>
  );
}

function Loading() {
  return <span aria-label="Loading" className="mdfile-skeleton inline-block h-3 w-14 align-middle" />;
}

function FileChip({ output }: { output: RunOutputRecord }) {
  const Icon =
    output.kind === "image" ? ImageIcon : output.kind === "mockup" ? FileCode2 : output.kind === "report" ? FileText : Paperclip;
  return (
    <span data-file-chip="" title={output.filename} className="flex min-w-0 items-center gap-1">
      {output.kind === "image" && !output.missing && !output.generating ? (
        <img
          onError={() => void outputAvailable(output.id)}
          src={getOutputContentUrl(output.id)}
          alt=""
          loading="lazy"
          className="h-4 w-4 shrink-0 rounded-xs bg-surface-canvas object-cover"
        />
      ) : (
        <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" />
      )}
      <span data-file-chip-name="" className={output.missing ? "truncate line-through" : "truncate"}>{shortFileName(output.filename)}</span>
    </span>
  );
}

/** The same ring as the composer's context meter, small. */
function Ring({ fraction }: { fraction: number }) {
  const r = 6;
  const c = 2 * Math.PI * r;
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5 -rotate-90">
      <circle cx="8" cy="8" r={r} fill="none" strokeWidth="2" className="stroke-hairline-strong" />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={`${c * Math.min(1, Math.max(0, fraction))} ${c}`}
        className="stroke-fg-2"
      />
    </svg>
  );
}
