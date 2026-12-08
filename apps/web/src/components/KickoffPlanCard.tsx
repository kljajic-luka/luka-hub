import { ArrowRight, Check, Compass } from "lucide-react";
import type { KickoffPlanData, ThreadMode } from "../types.ts";

interface KickoffPlanCardProps {
  plan: KickoffPlanData;
  busy: boolean;
  buildStarted: boolean;
  hasUnansweredQuestions: boolean;
  mode: ThreadMode;
  canStartBuild: boolean;
  buildAgentLabel?: string;
  onStartBuilding: () => Promise<void> | void;
}

/**
 * Day one: turns the teammate's kickoff reply into a structured launchpad ("First version",
 * "Start with", "Then") with a one-click "Start building" action that enters Edit mode in an
 * isolated worktree and runs Step 1.
 */
export function KickoffPlanCard({
  plan,
  busy,
  buildStarted,
  hasUnansweredQuestions,
  mode,
  canStartBuild,
  buildAgentLabel,
  onStartBuilding
}: KickoffPlanCardProps) {
  const showAction = !buildStarted && canStartBuild;

  return (
    <section
      aria-label="First plan"
      className="mt-4 rounded-2xl bg-[var(--bg-surface)] p-4 hairline"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--text-primary)]">
          {buildStarted ? (
            <Check className="h-4 w-4 shrink-0 text-[var(--status-ok)]" aria-hidden />
          ) : (
            <Compass className="h-4 w-4 shrink-0 text-[var(--accent-fg)]" aria-hidden />
          )}
          <span>{buildStarted ? "First plan · Started" : "First plan"}</span>
        </div>
        <span className="text-[11.5px] text-[var(--text-subtle)]">Saved to STATE.md</span>
      </div>

      <div className="mt-3 space-y-2.5">
        {plan.v1Summary && (
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-subtle)]">
              First version
            </div>
            <p className="mt-0.5 break-words text-[13px] leading-relaxed text-[var(--text-primary)]">
              {plan.v1Summary}
            </p>
          </div>
        )}

        {plan.startingStep && (
          <div className="rounded-xl bg-[var(--bg-card)] px-3 py-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--accent-fg)]">
              Start with
            </div>
            <p className="mt-0.5 break-words text-[13.5px] font-medium leading-snug text-[var(--text-primary)]">
              {plan.startingStep}
            </p>
          </div>
        )}

        {plan.nextSteps.length > 0 && (
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-subtle)]">
              Then
            </div>
            <ol className="mt-1 space-y-1 text-[12.5px] leading-snug text-[var(--text-secondary)]">
              {plan.nextSteps.slice(0, 3).map((step, i) => (
                <li key={`${i}-${step}`} className="flex items-baseline gap-2">
                  <span className="shrink-0 font-mono text-[11px] text-[var(--text-subtle)]">
                    {i + 2}.
                  </span>
                  <span className="min-w-0 break-words">{step}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      {showAction && (
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border-hairline)] pt-3">
          <span className="min-w-0 text-[12px] leading-snug text-[var(--text-muted)]">
            {hasUnansweredQuestions
              ? "Answer the decisions above first, or jump straight in."
              : mode === "ask"
                ? `Switches to Edit in an isolated worktree${buildAgentLabel ? ` · ${buildAgentLabel}` : ""}`
                : `Starts in an isolated worktree${buildAgentLabel ? ` · ${buildAgentLabel}` : ""}`}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onStartBuilding()}
            className={`${hasUnansweredQuestions ? "btn" : "btn btn-primary"} btn-sm min-h-[44px] shrink-0 sm:min-h-0`}
          >
            <span>{busy ? "Working…" : hasUnansweredQuestions ? "Start anyway" : "Start building"}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}
    </section>
  );
}
