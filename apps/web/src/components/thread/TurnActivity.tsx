import { AlertCircle, Brain, Check, ChevronRight, FileText, Loader2, Pencil, Search, Terminal, Wrench } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { AgentActivityItem, PlanTodoItem } from "../../types.ts";
import { groupToolActivity } from "../../utils/streamReducer.ts";
import {
  activityLine,
  classifyStep,
  failedStepLine,
  summarizeActivity,
  thoughtLabel,
  type Density,
  type FooterFile
} from "../../utils/turnAnatomy.ts";
import { PhaseTrack } from "../PhaseTrack.tsx";
import { PlanChecklist } from "../PlanChecklist.tsx";

/** Failed steps shown as their own rows; more are counted on the activity row. */
const MAX_FAILED_ROWS = 2;

interface TurnActivityProps {
  activity: AgentActivityItem[];
  density: Density;
  streaming: boolean;
  hasError?: boolean;
  startedAt: string;
  lastEventAt?: number;
  todos?: PlanTodoItem[];
  /** Files this turn changed (edit chips). */
  files: readonly FooterFile[];
  onOpenFileDiff?: (filePath: string | null) => void;
  onOpenWorkspaceFile?: (relPath: string, absPath: string) => void;
  preserveAnchorDuringToggle: (panel: HTMLElement | null, toggle: () => void) => void;
}

function toolIcon(name: string) {
  if (/bash|command|terminal|run_/i.test(name)) return Terminal;
  if (/grep|search|find|glob/i.test(name)) return Search;
  if (/read|view|edit|write/i.test(name)) return FileText;
  return Wrench;
}

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function ActivityHeartbeat({ lastEventAt }: { lastEventAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.floor((now - lastEventAt) / 1000);
  return (
    <div className="min-h-9 text-meta leading-[18px] text-fg-3">
      {seconds >= 8 && <div className="tabular-nums">last event {seconds}s ago</div>}
      {seconds >= 30 && <div role="status">Still running — long reasoning or test pass</div>}
    </div>
  );
}

function ToolOutput({ output }: { output: string }) {
  const [full, setFull] = useState(false);
  const lines = output.split("\n");
  return (
    <>
      <pre className="mt-1 ml-5 max-h-[140px] overflow-auto rounded-md bg-surface-raised px-2.5 py-2 font-mono text-caption leading-relaxed text-fg-3 hairline thin-scroll scroll-chain">
        {full ? output : lines.slice(0, 80).join("\n")}
      </pre>
      {lines.length > 80 && (
        <button type="button" className="btn hit-44 ml-5" onClick={() => setFull(!full)}>
          {full ? "Show less" : "Show full output"}
        </button>
      )}
    </>
  );
}

function ActivityRow({ item, streaming }: { item: AgentActivityItem; streaming: boolean }) {
  const [outputOpen, setOutputOpen] = useState(false);
  if (item.kind === "thinking") {
    return (
      <div className="flex items-start gap-2 py-0.5 text-fg-3">
        <Brain className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-3" aria-hidden />
        <div className="min-w-0 whitespace-pre-wrap break-words leading-relaxed">{item.title}</div>
      </div>
    );
  }

  const running = streaming && item.status === "running";
  const Icon = running ? Loader2 : item.status === "error" ? AlertCircle :
    item.status === "done" ? Check : toolIcon(item.title);
  const row = (
    <>
      <Icon className={`h-3.5 w-3.5 shrink-0 ${running ? "motion-safe:animate-spin" : ""}`}
        role={item.status ? "img" : undefined} aria-label={running ? "Running" : item.status === "running" ? "Stopped" : item.status}
        aria-hidden={item.status ? undefined : true} />
      <span className="min-w-0 truncate font-mono text-caption font-medium text-fg" title={item.title}>
        {item.title}
      </span>
      {item.detail && (
        <span className="min-w-0 flex-1 truncate font-mono text-caption text-fg-3" title={item.detail}>
          {item.detail}
        </span>
      )}
      {item.durationMs !== undefined && (
        <span className="ml-auto shrink-0 font-mono text-caption tabular-nums text-fg-3">
          {formatDurationMs(item.durationMs)}
        </span>
      )}
    </>
  );
  const rowClass = "flex w-full items-center gap-2 rounded-sm py-1 text-left text-fg-2";
  if (!item.outputPreview) return <div className={rowClass}>{row}</div>;
  return (
    <div>
      <button type="button" className={`${rowClass} hover:bg-surface-hover`}
        aria-expanded={outputOpen} onClick={() => setOutputOpen(!outputOpen)}>
        {row}
        <ChevronRight className={`h-3 w-3 shrink-0 ${outputOpen ? "rotate-90" : ""}`} aria-hidden />
      </button>
      {outputOpen && <ToolOutput output={item.outputPreview} />}
    </div>
  );
}

function InspectionGroup({ items, paths, streaming, defaultOpen, onOpenFile }: {
  items: AgentActivityItem[];
  paths: string[];
  streaming: boolean;
  defaultOpen: boolean;
  onOpenFile?: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState(defaultOpen);
  return (
    <div>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 rounded-sm py-1 text-left text-fg-2 hover:bg-surface-hover">
        <Search className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>
          {paths.length > 0 ? `Inspected ${paths.length} ${paths.length === 1 ? "file" : "files"}`
            : `${items.length} inspection ${items.length === 1 ? "step" : "steps"}`}
        </span>
        <ChevronRight className={`h-3 w-3 shrink-0 ${expanded ? "rotate-90" : ""}`} aria-hidden />
      </button>
      {expanded && (
        <div className="ml-5 space-y-1">
          {onOpenFile && paths.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {paths.map((path) => (
                <button key={path} type="button" title={path} onClick={() => onOpenFile(path)}
                  className="max-w-full truncate rounded-sm bg-surface-raised px-2 py-1 font-mono text-caption hairline">
                  {path}
                </button>
              ))}
            </div>
          )}
          {items.map((item, index) => <ActivityRow key={item.id ?? index} item={item} streaming={streaming} />)}
        </div>
      )}
    </div>
  );
}

/**
 * One folded row (report 5.3: 13/16, muted, one line). A React collapsible, not `<details>`:
 * Safari 18 breaks `<details>` under `content-visibility` (C3).
 */
function FoldRow({ kind, icon, label, open, canOpen, onToggle, children, tone = "muted" }: {
  kind: "thought" | "activity";
  icon: ReactNode;
  label: ReactNode;
  open: boolean;
  canOpen: boolean;
  onToggle: () => void;
  children?: ReactNode;
  tone?: "muted" | "live";
}) {
  const bodyId = useId();
  return (
    <div data-turn-row={kind} data-open={open}>
      <button
        type="button"
        disabled={!canOpen}
        aria-expanded={canOpen ? open : undefined}
        aria-controls={canOpen ? bodyId : undefined}
        onClick={onToggle}
        className={`turn-row hit-44 ${tone === "live" ? "text-fg-2" : ""}`}
      >
        {icon}
        <span className="min-w-0 truncate">{label}</span>
        {canOpen && <ChevronRight className={`turn-row-chevron ${open ? "rotate-90" : ""}`} aria-hidden />}
      </button>
      {canOpen && (
        <div className="activity-body" id={bodyId} data-expanded={open} inert={!open}>
          <div className="min-h-0 overflow-hidden">{open ? children : null}</div>
        </div>
      )}
    </div>
  );
}

/** "✎ ci.yml +12 −3" for each file the turn changed; a click opens Changes for that file. */
export function EditChips({ files, onOpenFileDiff, max = 6 }: {
  files: readonly FooterFile[];
  onOpenFileDiff?: (filePath: string | null) => void;
  max?: number;
}) {
  if (files.length === 0) return null;
  const visible = files.slice(0, max);
  const overflow = files.length - visible.length;
  return (
    <div data-turn-row="edits" className="flex flex-wrap items-center gap-1.5" aria-label="Files changed in this turn">
      {visible.map((file) => {
        const name = file.path.split(/[\\/]/).pop() ?? file.path;
        return (
          <button
            key={file.path}
            type="button"
            title={file.path}
            disabled={!onOpenFileDiff}
            onClick={() => onOpenFileDiff?.(file.path)}
            className="edit-chip"
          >
            <Pencil className="h-3 w-3 shrink-0 text-fg-3" aria-hidden />
            <span className="truncate">{name}</span>
            {(file.additions > 0 || file.deletions > 0) && (
              <span className="shrink-0 tabular-nums">
                <span className="text-diff-add-fg">+{file.additions}</span>{" "}
                <span className="text-diff-del-fg">−{file.deletions}</span>
              </span>
            )}
          </button>
        );
      })}
      {overflow > 0 && (
        <button type="button" className="edit-chip" disabled={!onOpenFileDiff} onClick={() => onOpenFileDiff?.(null)}>
          +{overflow} more
        </button>
      )}
    </div>
  );
}

/**
 * Everything a turn shows above its prose (ADR 0048 C1): the thinking row, one activity
 * row for every tool step, failed steps broken out, and the edit chips.
 */
export function TurnActivity({
  activity, density, streaming, hasError, startedAt, lastEventAt, todos, files,
  onOpenFileDiff, onOpenWorkspaceFile, preserveAnchorDuringToggle
}: TurnActivityProps) {
  const verbose = density === "verbose";
  const [thoughtOpen, setThoughtOpen] = useState<boolean | null>(null);
  const [activityOpen, setActivityOpen] = useState<boolean | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const summary = useMemo(() => summarizeActivity(activity), [activity]);
  const groups = useMemo(() => groupToolActivity(activity.filter((a) => a.kind === "tool" && classifyStep(a) !== "plan")), [activity]);
  const thinking = useMemo(() => activity.filter((a) => a.kind === "thinking"), [activity]);
  // A failed read or search is routine (grep with no match); only actions break out.
  const failed = useMemo(
    () => summary.failed.filter((item) => !["read", "search"].includes(classifyStep(item))),
    [summary.failed]
  );
  const showThought = thoughtOpen ?? verbose;
  const showActivity = activityOpen ?? verbose;

  useEffect(() => {
    const el = timeline.current;
    if (!streaming || !showActivity || !el) return;
    el.scrollTop = el.scrollHeight;
  }, [streaming, showActivity, activity]);

  const toggle = (set: (fn: (v: boolean | null) => boolean) => void, current: boolean) => () =>
    preserveAnchorDuringToggle(panel.current, () => set(() => !current));

  const thinkingNow = streaming && activity.at(-1)?.kind === "thinking";
  const current = streaming ? summary.current : null;
  const hiddenFailed = Math.max(0, failed.length - MAX_FAILED_ROWS);
  const groupsShown = density !== "summary";

  const activityLabel = (
    <>
      {summary.toolCount > 0 ? activityLine(summary) : "Working"}
      {current && (
        <span className="text-fg-3">
          {" · "}
          <span className="font-mono text-caption">{current.title}{current.detail ? ` ${current.detail.split("\n")[0]}` : ""}</span>
        </span>
      )}
      {hiddenFailed > 0 && <span className="text-danger-fg">{` · ${hiddenFailed} more failed`}</span>}
    </>
  );

  return (
    <div ref={panel} data-turn-activity className="mb-3 min-w-0 space-y-1">
      {streaming && density !== "summary" && (
        <PhaseTrack activity={activity} streaming={streaming} hasError={hasError} />
      )}
      {streaming && <ActivityHeartbeat lastEventAt={lastEventAt ?? Date.parse(startedAt)} />}

      {groupsShown && (summary.hasThinking || thinkingNow) && (
        <FoldRow
          kind="thought"
          icon={<Brain className="h-3.5 w-3.5 shrink-0" aria-hidden />}
          label={<span className={thinkingNow ? "shimmer-text" : undefined}>{thoughtLabel(summary, thinkingNow)}</span>}
          open={showThought}
          canOpen={thinking.length > 0}
          onToggle={toggle(setThoughtOpen, showThought)}
        >
          <div className="mt-1 max-h-[240px] space-y-1.5 overflow-y-auto rounded-lg bg-surface-raised px-3.5 py-2.5 text-meta hairline thin-scroll scroll-chain">
            {thinking.map((item, index) => <ActivityRow key={index} item={item} streaming={streaming} />)}
          </div>
        </FoldRow>
      )}

      {groupsShown && (summary.toolCount > 0 || (streaming && !thinkingNow) || Boolean(todos?.length)) && (
        <FoldRow
          kind="activity"
          tone={streaming ? "live" : "muted"}
          icon={current
            ? <Loader2 className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" aria-hidden />
            : <Wrench className="h-3.5 w-3.5 shrink-0" aria-hidden />}
          label={activityLabel}
          open={showActivity}
          canOpen={groups.length > 0 || Boolean(todos?.length)}
          onToggle={toggle(setActivityOpen, showActivity)}
        >
          {todos && todos.length > 0 && <div className="pt-1.5"><PlanChecklist todos={todos} /></div>}
          {groups.length > 0 && (
            <div ref={timeline} className="mt-1 max-h-[240px] space-y-1.5 overflow-y-auto rounded-lg bg-surface-raised px-3.5 py-2.5 text-meta hairline thin-scroll scroll-chain">
              {groups.map((group) => group.inspectionPaths ? (
                <InspectionGroup key={group.key} items={group.items} paths={group.inspectionPaths}
                  streaming={streaming} defaultOpen={verbose} onOpenFile={onOpenWorkspaceFile && ((path) => onOpenWorkspaceFile(path, path))} />
              ) : <ActivityRow key={group.key} item={group.items[0]!} streaming={streaming} />)}
            </div>
          )}
        </FoldRow>
      )}

      {failed.slice(0, MAX_FAILED_ROWS).map((item, index) => (
        <div key={item.id ?? `failed-${index}`} data-turn-row="failed" data-craft-allow-color className="turn-row turn-row-failed" role="note">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 truncate font-mono text-caption" title={item.detail ?? item.title}>{failedStepLine(item)}</span>
        </div>
      ))}

      {files.length > 0 && <div className="pt-1"><EditChips files={files} onOpenFileDiff={onOpenFileDiff} /></div>}
    </div>
  );
}
