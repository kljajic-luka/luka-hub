import * as Popover from "@radix-ui/react-popover";
import { Minimize2, RotateCcw } from "lucide-react";
import { useState } from "react";
import type { ContextBudgetMeta, ThreadRecord } from "../types.ts";
import { formatChars, resolveThreadContextUsage } from "../utils/format.ts";

interface ContextRingProps {
  thread: ThreadRecord | null;
  selectedAgent: string;
  activeModel?: string;
  contextBudget: ContextBudgetMeta | null;
  hasMessages?: boolean;
  busy?: boolean;
  compacting?: boolean;
  onCompactSession: () => Promise<void>;
  onResetSession: () => Promise<void>;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  }
  return String(n);
}

export function ContextRing({
  thread,
  selectedAgent,
  activeModel,
  contextBudget,
  hasMessages = false,
  busy = false,
  compacting = false,
  onCompactSession,
  onResetSession
}: ContextRingProps) {
  const [resetting, setResetting] = useState(false);

  const sessionId = thread?.agentSessions?.[selectedAgent];
  const {
    usage: ctxUsage,
    effectiveWindow,
    fraction: usageFraction,
    isEstimated
  } = resolveThreadContextUsage(thread, selectedAgent, activeModel);

  let fraction = usageFraction;
  let pctLabel: string | null = null;
  let headline = "Context";
  let detail = "New CLI session starts on next turn";

  if (ctxUsage && ctxUsage.usedTokens > 0 && effectiveWindow && effectiveWindow > 0) {
    const pct = Math.round(fraction * 100);
    pctLabel = `${pct}%`;
    headline = `${formatTokens(ctxUsage.usedTokens)} / ${formatTokens(effectiveWindow)}${isEstimated ? "*" : ""} tokens (${pct}%)`;
    detail = sessionId ? `CLI session ${sessionId.slice(0, 8)} active` : "Latest turn usage";
  } else if (ctxUsage && ctxUsage.usedTokens > 0) {
    pctLabel = formatTokens(ctxUsage.usedTokens);
    headline = `${formatTokens(ctxUsage.usedTokens)} input tokens`;
    detail = sessionId ? `CLI session ${sessionId.slice(0, 8)} active` : "Latest turn usage";
  } else if (contextBudget && contextBudget.injectionMode === "global-only") {
    fraction = contextBudget.maxChars > 0 ? Math.min(1, Math.max(0, contextBudget.usedChars / contextBudget.maxChars)) : 0;
    const pct = Math.round(fraction * 100);
    headline = `${formatChars(contextBudget.usedChars)} Global Brain + repo AGENTS.md (${pct}%)`;
    detail = sessionId
      ? `CLI session ${sessionId.slice(0, 8)} active · Global Brain injected`
      : "Global Brain injected · repo reads its own AGENTS.md";
  } else if (contextBudget && contextBudget.injected === false) {
    fraction = 0;
    pctLabel = null;
    headline = "0 hub prefix injected";
    detail = sessionId
      ? `CLI session ${sessionId.slice(0, 8)} active · repo uses AGENTS.md directly`
      : "Repo uses AGENTS.md directly — no hub brain bundle needed";
  } else if (contextBudget && contextBudget.maxChars > 0) {
    fraction = Math.min(1, Math.max(0, contextBudget.usedChars / contextBudget.maxChars));
    const pct = Math.round(fraction * 100);
    headline = `${formatChars(contextBudget.usedChars)} / ${formatChars(contextBudget.maxChars)} brain bundle (${pct}%)`;
    detail = sessionId
      ? `CLI session ${sessionId.slice(0, 8)} active`
      : thread?.compactedSummary
        ? "Compacted handoff ready for next turn"
        : "No CLI turns yet in this thread";
  }

  const cacheTokens =
    (ctxUsage?.cacheReadTokens ?? 0) + (ctxUsage?.cacheCreationTokens ?? 0);
  const cacheHitPct =
    ctxUsage && ctxUsage.usedTokens > 0 && ctxUsage.cacheReadTokens
      ? Math.round((ctxUsage.cacheReadTokens / ctxUsage.usedTokens) * 100)
      : null;

  const strokeColor =
    fraction >= 0.9
      ? "var(--status-err)"
      : fraction >= 0.75
        ? "var(--status-warn)"
        : "var(--accent)";

  const radius = 7;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - fraction);

  async function handleReset() {
    if (busy || resetting || compacting) return;
    setResetting(true);
    try {
      await onResetSession();
    } finally {
      setResetting(false);
    }
  }

  const canCompact = Boolean(thread && (hasMessages || sessionId || (ctxUsage && ctxUsage.usedTokens > 0)));

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          title={`${headline} · ${detail}`}
          aria-label={`Session context: ${headline}`}
          className="hit-44 inline-flex h-8 min-w-[32px] shrink-0 items-center justify-center gap-1.5 rounded-[10px] px-1.5 text-[11.5px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 18 18"
            className="-rotate-90 shrink-0"
            aria-hidden
          >
            <circle
              cx="9"
              cy="9"
              r={radius}
              fill="none"
              stroke="var(--bg-active)"
              strokeWidth="2.2"
            />
            <circle
              cx="9"
              cy="9"
              r={radius}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: "stroke-dashoffset 400ms ease-out" }}
            />
          </svg>
          {pctLabel && <span className="hidden tabular-nums sm:inline">{pctLabel}</span>}
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="menu anim-pop w-[min(21rem,calc(100vw-24px))] p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
              Session context
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
              <span
                className={`dot ${sessionId ? "bg-[var(--status-ok)]" : "bg-[var(--text-subtle)]"}`}
              />
              {sessionId ? "Resuming CLI session" : "Fresh session"}
            </span>
          </div>

          <div className="mt-2.5">
            <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
              {headline}
            </div>
            <div className="mt-1.5 h-[5px] w-full overflow-hidden rounded-full bg-[var(--bg-active)]">
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{
                  width: `${Math.max(Math.round(fraction * 100), fraction > 0 ? 2 : 0)}%`,
                  background: strokeColor
                }}
              />
            </div>
            <div className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">{detail}</div>
          </div>

          {ctxUsage && (ctxUsage.outputTokens || cacheTokens > 0) && (
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-subtle)]">
              {cacheHitPct !== null && (
                <span>
                  Cached: {formatTokens(ctxUsage.cacheReadTokens ?? 0)} ({cacheHitPct}%)
                </span>
              )}
              {typeof ctxUsage.outputTokens === "number" && ctxUsage.outputTokens > 0 && (
                <span>Output: {formatTokens(ctxUsage.outputTokens)}</span>
              )}
            </div>
          )}

          {contextBudget && (
            <div className="mt-2.5 border-t border-[var(--border-hairline)] pt-2 text-[11.5px] text-[var(--text-subtle)]">
              {contextBudget.injectionMode === "global-only"
                ? `Layer 1 Global Brain (${formatChars(contextBudget.usedChars)}) + repo AGENTS.md`
                : contextBudget.injected === false
                  ? "Repo instructions: AGENTS.md directly (0 hub prefix)"
                  : `Brain bundle: ${formatChars(contextBudget.usedChars)} / ${formatChars(contextBudget.maxChars)}${sessionId ? " (sent on turn 1; CLI keeps history)" : ""}`}
            </div>
          )}

          {thread && (canCompact || sessionId) && (
            <div className="mt-2.5 flex items-center gap-1.5">
              {canCompact && (
                <button
                  type="button"
                  disabled={busy || compacting || resetting}
                  onClick={() => void onCompactSession()}
                  title={
                    busy
                      ? "Wait for the current turn to finish before compacting"
                      : "Summarize progress into a clean handoff brief and start a fresh CLI context"
                  }
                  className="btn btn-sm min-h-[44px] flex-1 justify-center sm:min-h-0"
                >
                  <Minimize2 className={`h-3.5 w-3.5 ${compacting ? "animate-pulse" : ""}`} />
                  {compacting ? "Compacting…" : "Compact session"}
                </button>
              )}
              {sessionId && (
                <button
                  type="button"
                  disabled={busy || resetting || compacting}
                  onClick={() => void handleReset()}
                  title={
                    busy
                      ? "Wait for the current turn to finish before resetting"
                      : "Drop CLI conversation ID and start blank on next turn"
                  }
                  className="btn btn-ghost btn-sm min-h-[44px] justify-center text-[var(--text-secondary)] sm:min-h-0"
                >
                  <RotateCcw className={`h-3.5 w-3.5 ${resetting ? "animate-spin" : ""}`} />
                  {resetting ? "Resetting…" : "Start fresh"}
                </button>
              )}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
