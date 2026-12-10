import { AlertCircle, Brain, Check, ChevronRight, FileText, Loader2, Search, Terminal, Wrench } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { AgentActivityItem, FileChangeSummary, PlanTodoItem } from "../types.ts";
import { groupToolActivity } from "../utils/streamReducer.ts";
import { buildLiveFileChips, LiveFileChips } from "./LiveFileChips.tsx";
import { PhaseTrack } from "./PhaseTrack.tsx";
import { PlanChecklist } from "./PlanChecklist.tsx";

interface ThinkingActivityPanelProps {
  activity: AgentActivityItem[];
  streaming: boolean;
  hasError?: boolean;
  hasProse: boolean;
  startedAt: string;
  lastEventAt?: number;
  activityDurationMs?: number;
  todos?: PlanTodoItem[];
  gitFiles?: FileChangeSummary[];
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
    <div className="min-h-9 text-[12px] leading-[18px] text-[var(--text-muted)]">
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
      <pre className="mt-1 ml-5 max-h-[140px] overflow-auto rounded-lg bg-[var(--bg-card)] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[var(--text-muted)] hairline thin-scroll scroll-chain">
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
      <div className="flex items-start gap-2 py-0.5 text-[var(--text-muted)]">
        <Brain className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" aria-hidden />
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
      <span className="min-w-0 truncate font-mono text-[11.5px] font-medium text-[var(--text-primary)]" title={item.title}>
        {item.title}
      </span>
      {item.detail && (
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[var(--text-muted)]" title={item.detail}>
          {item.detail}
        </span>
      )}
      {item.durationMs !== undefined && (
        <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
          {formatDurationMs(item.durationMs)}
        </span>
      )}
    </>
  );
  const rowClass = "flex w-full items-center gap-2 rounded-md py-1 text-left text-[var(--text-secondary)]";
  if (!item.outputPreview) return <div className={rowClass}>{row}</div>;
  return (
    <div>
      <button type="button" className={`${rowClass} hover:bg-[var(--bg-hover)]`}
        aria-expanded={outputOpen} onClick={() => setOutputOpen(!outputOpen)}>
        {row}
        <ChevronRight className={`h-3 w-3 shrink-0 ${outputOpen ? "rotate-90" : ""}`} aria-hidden />
      </button>
      {outputOpen && <ToolOutput output={item.outputPreview} />}
    </div>
  );
}

function InspectionGroup({ items, paths, streaming, onOpenFile }: {
  items: AgentActivityItem[];
  paths: string[];
  streaming: boolean;
  onOpenFile?: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 rounded-md py-1 text-left text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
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
                  className="max-w-full truncate rounded-md bg-[var(--bg-card)] px-2 py-1 font-mono text-[11px] hairline">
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

export function ThinkingActivityPanel({
  activity, streaming, hasError, hasProse, startedAt, lastEventAt, activityDurationMs, todos, gitFiles,
  onOpenFileDiff, onOpenWorkspaceFile, preserveAnchorDuringToggle
}: ThinkingActivityPanelProps) {
  const [expanded, setExpanded] = useState(streaming);
  const userToggled = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const bodyId = useId();
  const groups = useMemo(() => groupToolActivity(activity), [activity]);

  useEffect(() => {
    if (userToggled.current || !expanded || (streaming && !hasProse)) return;
    const collapse = () => {
      if (!userToggled.current) preserveAnchorDuringToggle(panel.current, () => setExpanded(false));
    };
    if (!streaming) {
      collapse();
      return;
    }
    const timer = window.setTimeout(collapse, 400);
    return () => window.clearTimeout(timer);
  }, [expanded, hasProse, preserveAnchorDuringToggle, streaming]);

  useEffect(() => {
    const el = timeline.current;
    if (!streaming || !expanded || !el) return;
    el.scrollTop = el.scrollHeight;
  }, [streaming, expanded, activity]);

  const tools = activity.filter((item) => item.kind === "tool");
  const { visible, overflow } = buildLiveFileChips(activity, gitFiles);
  const fileCount = visible.length + overflow;
  const start = Date.parse(startedAt);
  const elapsed = activityDurationMs ?? 0;
  const canExpand = activity.length > 0 || fileCount > 0 || Boolean(todos?.length);
  const label = streaming
    ? tools.length ? `Steps (${tools.length})` : "Activity"
    : [
        hasError ? "Run failed" : elapsed >= 1000 ? `Thought ${formatDurationMs(elapsed)}` : "Thought",
        `${tools.length} ${tools.length === 1 ? "tool" : "tools"}`,
        `${fileCount} ${fileCount === 1 ? "file" : "files"}`
      ].join(" · ");

  return (
    <div ref={panel} className="mb-3 min-w-0">
      {(streaming || hasError || expanded) && (
        <PhaseTrack activity={activity} streaming={streaming} hasError={hasError} />
      )}
      {streaming && <ActivityHeartbeat lastEventAt={lastEventAt ?? start} />}
      <button
        type="button"
        disabled={!canExpand}
        aria-expanded={canExpand ? expanded : undefined}
        aria-controls={canExpand ? bodyId : undefined}
        onClick={() => {
          userToggled.current = true;
          preserveAnchorDuringToggle(panel.current, () => setExpanded(!expanded));
        }}
        className="inline-flex min-h-8 max-w-full items-center gap-2 rounded-full px-2.5 text-left text-[12.5px] text-[var(--text-muted)] hairline enabled:hover:bg-[var(--bg-hover)]"
      >
        {hasError ? <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
          : <Brain className="h-3.5 w-3.5 shrink-0" aria-hidden />}
        <span>{label}</span>
        {canExpand && <ChevronRight className={`h-3.5 w-3.5 shrink-0 ${expanded ? "rotate-90" : ""}`} aria-hidden />}
      </button>
      <div className="activity-body" id={bodyId} data-expanded={expanded} inert={!expanded}>
        <div className="min-h-0 overflow-hidden">
          {todos && todos.length > 0 && <div className="pt-2"><PlanChecklist todos={todos} /></div>}
          {onOpenFileDiff && fileCount > 0 && (
            <div className="pt-2"><LiveFileChips activity={activity} gitFiles={gitFiles} onOpenFileDiff={onOpenFileDiff} /></div>
          )}
          {groups.length > 0 && (
            <div ref={timeline} className="mt-2 max-h-[240px] space-y-1.5 overflow-y-auto rounded-xl bg-[var(--bg-surface)] px-3.5 py-2.5 text-[12.5px] hairline thin-scroll scroll-chain">
              {groups.map((group) => group.inspectionPaths ? (
                <InspectionGroup key={group.key} items={group.items} paths={group.inspectionPaths}
                  streaming={streaming} onOpenFile={onOpenWorkspaceFile && ((path) => {
                    const matches = gitFiles?.filter((file) =>
                      file.path === path || file.path.endsWith(`/${path}`) || path.endsWith(`/${file.path}`)
                    );
                    onOpenWorkspaceFile(matches?.length === 1 ? matches[0]!.path : path, path);
                  })} />
              ) : <ActivityRow key={group.key} item={group.items[0]!} streaming={streaming} />)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
