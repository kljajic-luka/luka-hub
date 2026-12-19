import { ArrowRight, Check, ChevronDown, Compass } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import type { KickoffPlanData, ThreadMode } from "../types.ts";
import { planCardKey } from "../utils/decisions.ts";
import { Markdown } from "./Markdown.tsx";

interface KickoffPlanCardProps {
  plan: KickoffPlanData;
  busy: boolean;
  buildStarted: boolean;
  hasUnansweredQuestions: boolean;
  /**
   * The thread's last turn is this plan and nothing has acted on it: the hub's Needs you
   * (`decisionWait`). Only then does the card wait for approval, so it never says so while
   * Home, the sidebar and Soot say nothing waits.
   */
  waiting: boolean;
  mode: ThreadMode;
  canStartBuild: boolean;
  buildAgentLabel?: string;
  /**
   * The engine Start building would use is known not to run (ADR 0075 F42): the button waits and
   * this sentence says why; the bar offers the fix and another engine. Nothing changes the thread.
   */
  buildHeld?: string;
  onStartBuilding: () => Promise<void> | void;
  /** Folding is a layout change: the thread keeps the reader's line still (useThreadScrollLock). */
  onToggle?: (panel: HTMLElement | null, toggle: () => void) => void;
  /** Opens with the rest of the plan showing (tests and the gallery). */
  defaultOpen?: boolean;
}

/**
 * A plan in a thread (ADR 0075 F34): the goal, the first step and Review plan. Review plan
 * unfolds the rest in place, with Start building at its end. Reviewing only shows: it never
 * approves, starts work or changes whether the plan waits. Start building (or ⏎ on the
 * waiting card, ADR 0048 C5) is the one approval, and it builds in an isolated worktree.
 */
export function KickoffPlanCard({
  plan,
  busy,
  buildStarted,
  hasUnansweredQuestions,
  waiting,
  mode,
  canStartBuild,
  buildAgentLabel,
  buildHeld,
  onStartBuilding,
  onToggle,
  defaultOpen = false
}: KickoffPlanCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const showAction = !buildStarted && canStartBuild;
  // Waiting on Luka's approval: amber like every Needs-you card, the target of a Needs-you jump.
  const awaiting = waiting && showAction && !hasUnansweredQuestions && !busy && !buildHeld;
  const steps = plan.nextSteps.length;
  const hasMore = steps > 0 || showAction || Boolean(plan.savedTo);

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const action = planCardKey({
      key: e.key,
      repeat: e.repeat,
      modified: e.metaKey || e.ctrlKey || e.altKey,
      onCard: e.target === e.currentTarget,
      awaiting
    });
    if (action === "approve") {
      e.preventDefault();
      if (!buildHeld) void onStartBuilding();
    } else if (action === "composer") {
      const composer = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
      if (composer) {
        e.preventDefault();
        composer.focus();
      }
    } else if (e.key === "Enter" && e.repeat && e.target === e.currentTarget) {
      e.preventDefault();
    }
  }

  // The button stays the same element, so keyboard and VoiceOver focus stay on it.
  const toggle = () => {
    const flip = () => setOpen((was) => !was);
    if (onToggle) onToggle(panelRef.current, flip);
    else flip();
  };

  const eyebrow = buildStarted ? "Plan · Started" : awaiting ? "Waiting for your approval" : "Plan";
  // Plain words for the worktree (F34 recheck): the project's own files stay as they are.
  const where = mode === "ask" ? "Switches to Edit and builds in a separate copy" : "Builds in a separate copy of the project";

  return (
    <section
      data-craft="kickoff-plan"
      data-question-card={awaiting ? "true" : undefined}
      data-plan-open={open ? "true" : "false"}
      tabIndex={awaiting ? -1 : undefined}
      aria-label={awaiting ? "Plan, waiting for your approval" : "Plan"}
      onKeyDown={onKeyDown}
      className={`mt-4 scroll-mt-3 rounded-xl bg-surface-raised px-4 pb-2 pt-3.5 focus:outline-none ${
        awaiting ? "ring-1 ring-attention" : "hairline"
      }`}
    >
      <p className={`flex min-w-0 items-center gap-1.5 text-meta font-medium ${awaiting ? "text-attention" : "text-fg-3"}`}>
        {buildStarted ? (
          <Check className="size-3.5 shrink-0 text-success-fg" aria-hidden />
        ) : (
          <Compass className={`size-3.5 shrink-0 ${awaiting ? "text-attention" : "text-fg-3"}`} aria-hidden />
        )}
        <span className="min-w-0">{eyebrow}</span>
      </p>

      {plan.v1Summary && (
        <div className="mt-1.5" data-plan-goal>
          <span className="sr-only">Goal: </span>
          <Markdown size="sm" className="font-semibold">{plan.v1Summary}</Markdown>
        </div>
      )}

      {plan.startingStep && (
        <div className="mt-1.5" data-plan-first-step>
          <div className="text-caption font-medium text-accent-fg">Start with</div>
          <Markdown size="sm">{plan.startingStep}</Markdown>
        </div>
      )}

      {hasMore && (
        <div className="mt-2 flex min-h-[44px] items-center justify-between gap-2">
          <span className="min-w-0 text-meta text-fg-3">
            {steps > 0 ? `${steps + (plan.startingStep ? 1 : 0)} steps` : null}
          </span>
          <button
            type="button"
            data-plan-review
            aria-expanded={open}
            aria-controls={panelId}
            onClick={toggle}
            className={`${awaiting && !open ? "btn btn-primary" : "btn btn-ghost"} btn-sm min-h-[44px] shrink-0 sm:pointer-fine:min-h-0`}
          >
            <span>{open ? "Hide plan" : "Review plan"}</span>
            <ChevronDown className={`size-3.5 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden />
          </button>
        </div>
      )}

      {hasMore && (
        <div className="activity-body" data-expanded={open} inert={!open}>
          <div id={panelId} ref={panelRef} role="region" aria-label="The whole plan" className="min-h-0 overflow-hidden">
            {steps > 0 && (
              <div className="pb-1 pt-1">
                <div className="text-caption font-medium text-fg-3">Then</div>
                <Markdown size="sm">
                  {plan.nextSteps.map((step, i) => `${i + (plan.startingStep ? 2 : 1)}. ${step}`).join("\n")}
                </Markdown>
              </div>
            )}
            {plan.savedTo && <p className="pt-1 text-caption text-fg-3">Saved to {plan.savedTo}</p>}
            {showAction && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2.5 border-t border-hairline pb-1.5 pt-2.5">
                <span className="min-w-0 text-meta leading-snug text-fg-3">
                  {buildHeld
                    ? buildHeld
                    : hasUnansweredQuestions
                      ? "Answer the decisions above first, or jump straight in."
                      : `${where}${buildAgentLabel ? ` · ${buildAgentLabel}` : ""}`}
                </span>
                <button
                  type="button"
                  data-plan-approve
                  disabled={busy || Boolean(buildHeld)}
                  onClick={() => void onStartBuilding()}
                  className={`${hasUnansweredQuestions ? "btn" : "btn btn-primary"} btn-sm min-h-[44px] shrink-0 sm:pointer-fine:min-h-0`}
                >
                  <span>{busy ? "Working…" : hasUnansweredQuestions ? "Start anyway" : "Start building"}</span>
                  {awaiting && <kbd className="kbd !h-4 !bg-transparent !px-1 !text-current pointer-coarse:hidden" aria-hidden>⏎</kbd>}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
