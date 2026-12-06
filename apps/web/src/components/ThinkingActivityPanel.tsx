import {
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Search,
  Terminal,
  Wrench
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AgentActivityItem, MascotManifestResponse } from "../types.ts";
import { deriveMascotMood } from "../utils/mascot.ts";
import { MascotBtwPopover } from "./MascotBtwPopover.tsx";
import { MascotSprite } from "./MascotSprite.tsx";

interface ThinkingActivityPanelProps {
  activity: AgentActivityItem[];
  streaming: boolean;
  startedAt?: string;
  threadId?: string | null;
  workspaceId?: string;
  agent?: string | null;
  runId?: string | null;
  partialText?: string;
  hasError?: boolean;
  recentlyFinished?: boolean;
  isLastAssistant?: boolean;
  mascotManifest?: MascotManifestResponse | null;
  onOpenMascotLab?: () => void;
}

function toolIcon(name: string) {
  const low = name.toLowerCase();
  if (low.includes("bash") || low.includes("command") || low.includes("terminal") || low.includes("run_")) {
    return Terminal;
  }
  if (low.includes("grep") || low.includes("search") || low.includes("find") || low.includes("glob")) {
    return Search;
  }
  if (low.includes("read") || low.includes("view") || low.includes("edit") || low.includes("write")) {
    return FileText;
  }
  return Wrench;
}

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 60) {
    return totalSec < 10 ? `${totalSec.toFixed(1)}s` : `${Math.round(totalSec)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = Math.round(totalSec % 60);
  return `${mins}m ${secs}s`;
}

function formatElapsedSec(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}m ${rem}s`;
}

export function ThinkingActivityPanel({
  activity,
  streaming,
  startedAt,
  threadId,
  workspaceId,
  agent,
  runId,
  partialText,
  hasError,
  recentlyFinished,
  isLastAssistant,
  mascotManifest,
  onOpenMascotLab
}: ThinkingActivityPanelProps) {
  const [expanded, setExpanded] = useState(streaming);
  const [expandedOutputs, setExpandedOutputs] = useState<Record<number, boolean>>({});
  const [elapsedSec, setElapsedSec] = useState(0);
  const userToggledRef = useRef(false);
  const prevStreamingRef = useRef(streaming);
  const timelineRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const prev = prevStreamingRef.current;
    prevStreamingRef.current = streaming;
    if (!prev && streaming) {
      userToggledRef.current = false;
      setExpanded(true);
    } else if (prev && !streaming && !userToggledRef.current) {
      setExpanded(false);
    }
  }, [streaming]);

  useEffect(() => {
    if (!streaming) return;
    const base = startedAt ? Date.parse(startedAt) : Date.now();
    const startMs = Number.isFinite(base) ? base : Date.now();
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    update();
    const t = window.setInterval(update, 1000);
    return () => window.clearInterval(t);
  }, [streaming, startedAt]);

  const lastItem = activity[activity.length - 1];
  const tailLen = lastItem
    ? (lastItem.title?.length ?? 0) + (lastItem.outputPreview?.length ?? 0)
    : 0;

  useEffect(() => {
    if (streaming && expanded && timelineRef.current) {
      timelineRef.current.scrollTop = timelineRef.current.scrollHeight;
    }
  }, [streaming, expanded, activity.length, tailLen]);

  if (!streaming && activity.length === 0 && !hasError && !recentlyFinished) return null;

  const toolItems = activity.filter((a) => a.kind === "tool");
  const thinkingItems = activity.filter((a) => a.kind === "thinking");
  const totalToolDurationMs = toolItems.reduce((sum, item) => sum + (item.durationMs ?? 0), 0);

  const mood = deriveMascotMood({
    streaming,
    activity,
    elapsedSec,
    hasError,
    recentlyFinished
  });

  const stepLabel = toolItems.length > 0 ? `${toolItems.length} ${toolItems.length === 1 ? "step" : "steps"}` : null;
  const totalTimeLabel = totalToolDurationMs >= 1000 ? formatDurationMs(totalToolDurationMs) : null;

  let summaryLabel = "Thought";
  if (recentlyFinished) {
    summaryLabel = mood.narration;
  } else if (toolItems.length > 0 && thinkingItems.length > 0) {
    summaryLabel = `Thought · ${stepLabel}${totalTimeLabel ? ` · ${totalTimeLabel}` : ""}`;
  } else if (stepLabel) {
    summaryLabel = `${stepLabel}${totalTimeLabel ? ` · ${totalTimeLabel}` : ""}`;
  } else if (thinkingItems.length > 0) {
    summaryLabel = "Thought process";
  }

  const showMascotButton =
    streaming || Boolean(isLastAssistant) || Boolean(hasError) || Boolean(recentlyFinished);

  const canExpand = activity.length > 0;

  return (
    <div className="mb-3">
      {/* Status line + perched clickable mascot button (sibling buttons, never nested) */}
      <div className="flex max-w-full items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            if (!canExpand) return;
            userToggledRef.current = true;
            setExpanded((v) => !v);
          }}
          className={`inline-flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left text-[12.5px] transition-colors ${
            streaming
              ? "bg-[var(--bg-surface)] text-[var(--text-primary)] hairline"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          {streaming ? (
            <span className="dot shrink-0 animate-pulse bg-[var(--accent)]" />
          ) : (
            <Brain className="h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" />
          )}
          <span className="min-w-0 truncate font-medium">
            {streaming ? mood.narration : summaryLabel}
          </span>
          {streaming && toolItems.length > 0 && (
            <span className="shrink-0 rounded-full bg-[var(--bg-card)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
              Step {toolItems.length}
            </span>
          )}
          {streaming && elapsedSec > 0 && (
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-subtle)]">
              {formatElapsedSec(elapsedSec)}
            </span>
          )}
          {canExpand &&
            (expanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" />
            ))}
        </button>

        {showMascotButton && (
          <MascotBtwPopover
            state={mood.state}
            narration={mood.narration}
            manifest={mascotManifest}
            threadId={threadId}
            workspaceId={workspaceId}
            agent={agent}
            runId={runId}
            activity={activity}
            partialText={partialText}
            startedAt={startedAt}
            onOpenMascotLab={onOpenMascotLab}
            trigger={
              <button
                type="button"
                aria-label="Ask mascot /btw what is happening"
                title="Click for /btw check-in"
                className={`group/mascot inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 transition-[transform,background-color,box-shadow] active:scale-95 ${
                  streaming
                    ? "bg-[var(--accent-soft)] shadow-[0_0_0_1px_rgba(139,140,255,0.28)] hover:bg-[var(--bg-hover)]"
                    : "hover:bg-[var(--bg-hover)]"
                }`}
              >
                <MascotSprite state={mood.state} size={26} manifest={mascotManifest} />
                <span className="hidden pr-0.5 font-mono text-[10.5px] font-medium text-[var(--accent-fg)] group-hover/mascot:inline sm:inline">
                  /btw
                </span>
              </button>
            }
          />
        )}
      </div>

      {expanded && activity.length > 0 && (
        <div
          ref={timelineRef}
          className="mt-1.5 max-h-[240px] space-y-1.5 overflow-y-auto rounded-xl bg-[var(--bg-surface)] px-3.5 py-2.5 text-[12.5px] hairline thin-scroll"
        >
          {activity.map((item, idx) => {
            if (item.kind === "thinking") {
              return (
                <div key={idx} className="flex items-start gap-2 py-0.5 text-[var(--text-muted)]">
                  <Brain className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" />
                  <div className="min-w-0 whitespace-pre-wrap break-words leading-relaxed">
                    {item.title}
                  </div>
                </div>
              );
            }

            const Icon = toolIcon(item.title);
            const isRunning = item.status === "running" || (streaming && !item.status && idx === activity.length - 1);
            const isError = item.status === "error";
            const isDone = item.status === "done";
            const hasOutput = Boolean(item.outputPreview);
            const outputOpen = Boolean(expandedOutputs[idx]);

            return (
              <div key={item.id ?? idx} className="rounded-lg transition-colors">
                <div
                  onClick={
                    hasOutput
                      ? () =>
                          setExpandedOutputs((prev) => ({
                            ...prev,
                            [idx]: !prev[idx]
                          }))
                      : undefined
                  }
                  className={`flex items-center gap-2 py-0.5 text-[var(--text-secondary)] ${
                    hasOutput ? "cursor-pointer rounded-md px-1 -mx-1 hover:bg-[var(--bg-hover)]" : ""
                  }`}
                >
                  {isRunning ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-fg)]" />
                  ) : isError ? (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-err)]" />
                  ) : isDone ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-ok)]" />
                  ) : (
                    <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--accent-fg)]" />
                  )}

                  <span className="shrink-0 font-mono text-[11.5px] font-medium text-[var(--text-primary)]">
                    {item.title}
                  </span>

                  {item.detail && (
                    <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[var(--text-muted)]">
                      {item.detail}
                    </span>
                  )}

                  <span className="ml-auto flex shrink-0 items-center gap-1.5">
                    {item.durationMs !== undefined && (
                      <span className="font-mono text-[11px] tabular-nums text-[var(--text-subtle)]">
                        {formatDurationMs(item.durationMs)}
                      </span>
                    )}
                    {hasOutput &&
                      (outputOpen ? (
                        <ChevronDown className="h-3 w-3 text-[var(--text-subtle)]" />
                      ) : (
                        <ChevronRight className="h-3 w-3 text-[var(--text-subtle)]" />
                      ))}
                  </span>
                </div>

                {hasOutput && outputOpen && (
                  <pre className="mt-1 ml-5 max-h-[140px] overflow-auto rounded-lg bg-[var(--bg-card)] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[var(--text-muted)] hairline thin-scroll">
                    {item.outputPreview}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
