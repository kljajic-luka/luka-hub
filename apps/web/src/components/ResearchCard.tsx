import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  GitPullRequest,
  Loader2,
  RefreshCw,
  Sparkles
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ResearchRunRecord, RunOutputRecord } from "../types.ts";
import { copyToClipboard } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import { OutputCard } from "./OutputCard.tsx";

export type ResearchDisplayState = "sent" | "plan_started" | "researching" | "ready" | "failed";

export function deriveResearchDisplayState(run: ResearchRunRecord): ResearchDisplayState {
  if (run.status === "failed") return "failed";
  if (run.status === "ready") return "ready";
  if (run.status === "researching") {
    return run.note?.trim() ? "researching" : "plan_started";
  }
  return "sent";
}

const STEPS: ReadonlyArray<{ key: Exclude<ResearchDisplayState, "failed">; label: string }> = [
  { key: "sent", label: "Sent" },
  { key: "plan_started", label: "Plan started" },
  { key: "researching", label: "Researching" },
  { key: "ready", label: "Report ready" }
];

const STATE_BADGE: Record<
  ResearchDisplayState,
  { label: string; dotClass: string; textClass: string }
> = {
  sent: {
    label: "Sent",
    dotClass: "bg-[var(--accent)]",
    textClass: "text-[var(--text-primary)]"
  },
  plan_started: {
    label: "Plan started",
    dotClass: "bg-[var(--accent)]",
    textClass: "text-[var(--text-primary)]"
  },
  researching: {
    label: "Researching",
    dotClass: "bg-[var(--status-warn)]",
    textClass: "text-[var(--text-primary)]"
  },
  ready: {
    label: "Report ready",
    dotClass: "bg-[var(--status-ok)]",
    textClass: "text-[var(--text-primary)]"
  },
  failed: {
    label: "Failed",
    dotClass: "bg-[var(--status-err)]",
    textClass: "text-[var(--text-primary)]"
  }
};

function prStatusLabel(run: ResearchRunRecord): string | null {
  if (!run.prStatus) return null;
  const num = run.prNumber ? `PR #${run.prNumber}` : "Docs PR";
  if (run.prStatus === "merged") return `${num} · Merged`;
  if (run.prStatus === "auto_merge") return `${num} · Auto-merge`;
  if (run.prStatus === "open") return `${num} · Open`;
  if (run.prStatus === "failed") return "Docs PR failed";
  return num;
}

export interface ResearchCardProps {
  run: ResearchRunRecord;
  weeklyRuns: number;
  linkedOutput?: RunOutputRecord;
  collecting?: boolean;
  onOpenOutput?: (output: RunOutputRecord) => void;
  onCollectAgain?: (runId: string) => Promise<void> | void;
}

export function ResearchCard({
  run,
  weeklyRuns,
  linkedOutput,
  collecting = false,
  onOpenOutput,
  onCollectAgain
}: ResearchCardProps) {
  const [planOpen, setPlanOpen] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const displayState = deriveResearchDisplayState(run);
  const badge = STATE_BADGE[displayState];
  const stepIndex = displayState === "failed" ? -1 : STEPS.findIndex((s) => s.key === displayState);
  const prLabel = prStatusLabel(run);

  async function handleCopyPrompt() {
    const ok = await copyToClipboard(run.sentPrompt);
    if (!ok) return;
    setCopiedPrompt(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedPrompt(false);
      copyTimerRef.current = null;
    }, 2000);
  }

  return (
    <section
      data-research-card={run.id}
      data-research-state={displayState}
      aria-label={`Deep Research: ${run.title}`}
      className="my-3 rounded-2xl bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-soft)] hairline"
    >
      {/* Top bar: status pill, depth, weekly counter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-card)] px-2.5 py-0.5 text-[11.5px] font-semibold hairline ${badge.textClass}`}
          >
            {displayState === "researching" ? (
              <Loader2 className="h-3 w-3 motion-safe:animate-spin text-[var(--status-warn)]" aria-hidden />
            ) : displayState === "ready" ? (
              <CheckCircle2 className="h-3 w-3 text-[var(--status-ok)]" aria-hidden />
            ) : displayState === "failed" ? (
              <AlertTriangle className="h-3 w-3 text-[var(--status-err)]" aria-hidden />
            ) : (
              <span className={`h-2 w-2 rounded-full ${badge.dotClass}`} aria-hidden />
            )}
            <span>{badge.label}</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hairline">
            <Sparkles className="h-3 w-3 text-[var(--accent-fg)]" aria-hidden />
            <span>{run.depth === "max" ? "Max" : "Standard"}</span>
          </span>
          <span className="font-mono text-[11px] text-[var(--text-secondary)]">{run.area}</span>
        </div>

        <span
          data-research-weekly-count={weeklyRuns}
          className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-card)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hairline"
        >
          <Clock className="h-3 w-3 text-[var(--text-muted)]" aria-hidden />
          <span>
            {weeklyRuns} {weeklyRuns === 1 ? "run" : "runs"} this week
          </span>
        </span>
      </div>

      {/* Title */}
      <h3 className="mt-2.5 break-words text-[14.5px] font-semibold leading-snug text-[var(--text-primary)]">
        {run.title}
      </h3>

      {/* 4-step progress strip */}
      <ol
        aria-label="Research progress"
        className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]"
      >
        {STEPS.map((step, idx) => {
          const done = displayState !== "failed" && (stepIndex > idx || displayState === "ready");
          const current = displayState !== "failed" && stepIndex === idx && displayState !== "ready";
          return (
            <li key={step.key} className="inline-flex items-center gap-1.5">
              {idx > 0 && (
                <span aria-hidden className="text-[var(--text-muted)]">
                  →
                </span>
              )}
              <span
                className={
                  done
                    ? "font-medium text-[var(--text-primary)]"
                    : current
                      ? "font-semibold text-[var(--accent-fg)]"
                      : "text-[var(--text-secondary)]"
                }
              >
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>

      {/* State-specific details */}
      {displayState === "sent" && (
        <p className="mt-3 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          Waiting for the Gemini Grok Bot to open Deep Research and save the plan.
        </p>
      )}

      {displayState === "plan_started" && (
        <p className="mt-3 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          Proposed research plan saved unedited. Deep Research is starting in Gemini.
        </p>
      )}

      {displayState === "researching" && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg-card)] px-3 py-2 hairline">
          <p className="min-w-0 flex-1 break-words text-[12.5px] leading-relaxed text-[var(--text-primary)]">
            {run.note}
          </p>
          {run.chatUrl && (
            <a
              href={run.chatUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 text-[12px] font-medium text-[var(--accent-fg)] hover:underline"
            >
              <span>Open in Gemini</span>
              <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          )}
        </div>
      )}

      {/* Folded Research plan disclosure */}
      {run.planText?.trim() && (
        <div className="mt-3">
          <button
            type="button"
            aria-expanded={planOpen}
            onClick={() => setPlanOpen((v) => !v)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--bg-card)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] hairline sm:min-h-0"
          >
            {planOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden />
            )}
            <BookOpen className="h-3.5 w-3.5 text-[var(--accent-fg)]" aria-hidden />
            <span>Plan started</span>
          </button>
          {planOpen && (
            <div className="mt-2 rounded-xl bg-[var(--bg-card)] px-3.5 py-2.5 hairline">
              <Markdown size="sm">{run.planText}</Markdown>
            </div>
          )}
        </div>
      )}

      {/* Ready state: summary + OutputCard + PR chip */}
      {displayState === "ready" && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
            {run.folder && (
              <span className="rounded-md bg-[var(--bg-card)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--text-primary)] hairline">
                {run.folder}
              </span>
            )}
            <span>
              {run.claimsError
                ? `Claims table skipped (${run.claimsError})`
                : `${run.claimsCount ?? 0} claims parsed`}
            </span>
            {prLabel &&
              (run.prUrl ? (
                <a
                  href={run.prUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-card)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--accent-fg)] hover:bg-[var(--bg-hover)] hairline"
                >
                  <GitPullRequest className="h-3 w-3" aria-hidden />
                  <span>{prLabel}</span>
                </a>
              ) : (
                <span
                  title={run.prError ?? undefined}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-card)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--text-secondary)] hairline"
                >
                  <GitPullRequest className="h-3 w-3" aria-hidden />
                  <span>{prLabel}</span>
                </span>
              ))}
          </div>

          {linkedOutput && onOpenOutput && (
            <OutputCard output={linkedOutput} onOpen={onOpenOutput} />
          )}
        </div>
      )}

      {/* Failed state: plain reason + Collect again + Copy prompt for the Gemini app */}
      {displayState === "failed" && (
        <div className="mt-3 space-y-3">
          <p className="rounded-xl bg-[var(--bg-card)] px-3 py-2 text-[12.5px] leading-relaxed text-[var(--text-primary)] hairline">
            {run.error || "Deep Research did not finish."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {onCollectAgain && (
              <button
                type="button"
                disabled={collecting}
                onClick={() => void onCollectAgain(run.id)}
                className="btn btn-sm min-h-[44px] sm:min-h-0"
              >
                {collecting ? (
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                )}
                <span>{collecting ? "Collecting…" : "Collect again"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="btn btn-ghost btn-sm min-h-[44px] hairline sm:min-h-0"
            >
              {copiedPrompt ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" aria-hidden />
                  <span>Copied prompt</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden />
                  <span>Copy prompt for the Gemini app</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
