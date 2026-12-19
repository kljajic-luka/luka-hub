import { AlertCircle, Brain, Check, ChevronRight, FileText, Loader2, Pencil, Search, Terminal, Wrench } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AgentActivityItem, PlanTodoItem } from "../../types.ts";
import { type CiEvidence, type CiState } from "@luka-ai-hub/core/ciEvidence";
import { groupToolActivity } from "../../utils/streamReducer.ts";
import {
  classifyStep,
  failedStepLine,
  toolName,
  type Density,
  type FooterFile
} from "../../utils/turnAnatomy.ts";
import { PlanChecklist } from "../PlanChecklist.tsx";

interface TurnActivityProps {
  ci?: CiEvidence;
  activity: AgentActivityItem[];
  density: Density;
  streaming: boolean;
  open: boolean;
  todos?: PlanTodoItem[];
  onOpenWorkspaceFile?: (relPath: string, absPath: string) => void;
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
      {/* The act in plain words (S08); the engine's own name for the tool is the tooltip. */}
      <span data-tool-name className="shrink-0 text-caption font-medium text-fg" title={item.title}>
        {toolName(item)}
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

function InspectionGroup({ items, paths, streaming, expanded, toggle, onOpenFile }: {
  items: AgentActivityItem[];
  paths: string[];
  streaming: boolean;
  expanded: boolean;
  toggle: () => void;
  onOpenFile?: (path: string) => void;
}) {
  return (
    <div>
      <button type="button" aria-expanded={expanded} onClick={toggle}
        className="flex w-full items-center gap-2 rounded-sm py-1 text-left text-fg-2 hover:bg-surface-hover">
        <Search className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>
          {paths.length > 0 ? `Inspected ${paths.length} ${paths.length === 1 ? "file" : "files"}`
            : "Searches and inspections"}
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

export function WarningRows({ failures }: { failures: AgentActivityItem[] }) {
  const [all, setAll] = useState(false);
  return <>
    {(all ? failures : failures.slice(-2)).map((item, index) => <WarningRow key={item.id ?? index} item={item} />)}
    {failures.length > 2 && (
      <button type="button" className="turn-row hit-44 text-fg-2" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? "Show fewer failures" : `Show all ${failures.length} failures`}
      </button>
    )}
  </>;
}

function WarningRow({ item }: { item: AgentActivityItem }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-turn-row="failed" data-craft-allow-color>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="turn-row turn-row-failed">
        <AlertCircle className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{failedStepLine(item)}</span>
        <ChevronRight className={`size-3 shrink-0 ${open ? "rotate-90" : ""}`} aria-hidden />
      </button>
      {open && <div className="text-meta text-fg-2">
        <ActivityRow item={{ ...item, outputPreview: undefined }} streaming={false} />
        {item.outputPreview && <ToolOutput output={item.outputPreview} />}
      </div>}
    </div>
  );
}

const CI_WORD: Record<CiState, string> = {
  queued: "Queued", running: "Running", passed: "Passed", skipped: "Skipped", cancelled: "Cancelled",
  superseded: "Superseded", failed: "Failed", unknown: "Unknown"
};

/** The checks GitHub named for this turn's wait, each with the state it was last seen in. */
function CiChecks({ ci }: { ci: CiEvidence }) {
  return (
    <ul data-turn-ci aria-label="CI checks" className="rounded-lg bg-surface-raised px-3.5 py-2.5 text-meta hairline">
      {ci.checks.length === 0 && <li className="text-fg-3">CI requested. Step details are unavailable.</li>}
      {ci.checks.map((check) => (
        <li key={check.id} className="flex items-center justify-between gap-3 py-0.5">
          <span className="min-w-0 truncate text-fg-2" title={check.label}>{check.label}</span>
          <span className={`shrink-0 ${check.state === "failed" ? "text-danger-fg" : check.state === "passed" ? "text-success-fg" : "text-fg-3"}`}>
            {CI_WORD[check.state]}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Owned by the stable message row, including when the stream receives its saved ID. */
export function TurnActivity({ activity, ci, density, streaming, open, todos, onOpenWorkspaceFile }: TurnActivityProps) {
  const [choices, setChoices] = useState<Map<string, boolean>>(() => new Map());
  const mounted = useRef(open);
  const timeline = useRef<HTMLDivElement>(null);
  const tail = useRef(true);
  const visible = open || mounted.current;
  const groups = useMemo(() => visible ? groupToolActivity(activity.filter(a =>
    a.kind === "thinking" || classifyStep(a) !== "plan")) : [], [activity, visible]);

  useLayoutEffect(() => {
    if (open) mounted.current = true;
    const el = timeline.current;
    if (el && streaming && tail.current) el.scrollTop = el.scrollHeight;
  }, [streaming, open, activity]);


  return (
    <div className="activity-body" data-expanded={open} inert={!open}>
      <div className="min-h-0 overflow-hidden">
      {visible && <div data-turn-activity className="mt-1 min-w-0 space-y-1">
      {!!todos?.length && <PlanChecklist todos={todos} defaultOpen />}
      {ci && <CiChecks ci={ci} />}
      {!!groups.length && (
        <div ref={timeline} onScroll={e => {
          const el = e.currentTarget;
          tail.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
        }} className="max-h-[240px] space-y-1.5 overflow-y-auto rounded-lg bg-surface-raised px-3.5 py-2.5 text-meta hairline thin-scroll scroll-chain">
          {activity[0]?.historyTruncated && <p className="text-fg-3">Earlier activity omitted</p>}
          {groups.map(group => {
            if (!group.inspectionPaths) return <ActivityRow key={group.key} item={group.items[0]!} streaming={streaming} />;
            const ids = group.items.map(item => item.id ?? item.detail ?? group.key);
            const expanded = ids.map(id => choices.get(id)).find(value => value !== undefined) ?? density === "verbose";
            return <InspectionGroup key={group.key} items={group.items} paths={group.inspectionPaths}
              streaming={streaming} expanded={expanded}
              toggle={() => setChoices(prev => {
                const next = new Map(prev);
                for (const id of ids) next.set(id, !expanded);
                return next;
              })}
              onOpenFile={onOpenWorkspaceFile && ((path) => onOpenWorkspaceFile(path, path))} />;
          })}
        </div>
      )}
      </div>}
      </div>
    </div>
  );
}
