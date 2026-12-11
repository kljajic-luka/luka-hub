import { ArrowRight, Check, Compass } from "lucide-react";
import type { KeyboardEvent } from "react";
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
  // Waiting on Luka's approval (ADR 0048 C5): amber like every Needs-you card, the target of
  // a Needs-you jump, ⏎ approves and Esc goes to the composer.
  const awaiting = showAction && !hasUnansweredQuestions && !busy;

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (!awaiting || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Enter" && e.target === e.currentTarget) {
      e.preventDefault();
      void onStartBuilding();
    } else if (e.key === "Escape") {
      const composer = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
      if (composer) {
        e.preventDefault();
        composer.focus();
      }
    }
  }

  return (
    <section
      data-craft="kickoff-plan"
      data-question-card={awaiting ? "true" : undefined}
      tabIndex={awaiting ? -1 : undefined}
      aria-label={awaiting ? "First plan, waiting for your approval" : "First plan"}
      onKeyDown={onKeyDown}
      className={`mt-4 scroll-mt-3 overflow-hidden rounded-xl bg-surface-raised p-4 focus:outline-none ${
        awaiting ? "ring-1 ring-attention" : "hairline"
      }`}
    >
      <div className={`flex flex-wrap items-center justify-between gap-2 ${awaiting ? "-mx-4 -mt-4 mb-1 h-10 bg-attention-tint px-4" : ""}`}>
        <div className="flex items-center gap-2 text-meta font-semibold text-fg">
          {buildStarted ? (
            <Check className="h-4 w-4 shrink-0 text-success-fg" aria-hidden />
          ) : (
            <Compass className={`h-4 w-4 shrink-0 ${awaiting ? "text-attention" : "text-accent-fg"}`} aria-hidden />
          )}
          <span>{buildStarted ? "First plan · Started" : awaiting ? "First plan · Waiting for your approval" : "First plan"}</span>
        </div>
        <span className="text-caption text-fg-3">Saved to STATE.md</span>
      </div>

      <div className="mt-3 space-y-2.5">
        {plan.v1Summary && (
          <div>
            <div className="text-caption font-medium uppercase tracking-wide text-fg-3">
              First version
            </div>
            <p className="mt-0.5 break-words text-ui leading-relaxed text-fg">
              {plan.v1Summary}
            </p>
          </div>
        )}

        {plan.startingStep && (
          <div className="rounded-lg bg-surface-raised px-3 py-2.5">
            <div className="text-caption font-semibold uppercase tracking-wide text-accent-fg">
              Start with
            </div>
            <p className="mt-0.5 break-words text-ui font-medium leading-snug text-fg">
              {plan.startingStep}
            </p>
          </div>
        )}

        {plan.nextSteps.length > 0 && (
          <div>
            <div className="text-caption font-medium uppercase tracking-wide text-fg-3">
              Then
            </div>
            <ol className="mt-1 space-y-1 text-meta leading-snug text-fg-2">
              {plan.nextSteps.slice(0, 3).map((step, i) => (
                <li key={`${i}-${step}`} className="flex items-baseline gap-2">
                  <span className="shrink-0 font-mono text-caption text-fg-3">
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
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 border-t border-hairline pt-3">
          <span className="min-w-0 text-meta leading-snug text-fg-3">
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
            {awaiting && <kbd className="kbd !h-4 !bg-transparent !px-1 !text-current pointer-coarse:hidden" aria-hidden>⏎</kbd>}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}
    </section>
  );
}
