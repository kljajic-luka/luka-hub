import { Check } from "lucide-react";
import type { AgentActivityItem } from "../types.ts";
import { deriveRunPhaseState } from "../utils/runPhases.ts";

interface PhaseTrackProps {
  activity: AgentActivityItem[];
  streaming: boolean;
  hasError?: boolean;
  isDone?: boolean;
  compact?: boolean;
}

export function PhaseTrack({
  activity,
  streaming,
  hasError,
  isDone = !streaming,
  compact = false
}: PhaseTrackProps) {
  if (!streaming && activity.length === 0) return null;
  const { steps } = deriveRunPhaseState({
    activity,
    isRunning: streaming,
    isDone,
    hasError
  });

  return (
    <nav aria-label="Run progress phases" className="flex flex-wrap items-center gap-1">
      {steps.map((step, idx) => {
        const isCurrent = step.status === "current";
        const isStepDone = step.status === "done";
        return (
          <div key={step.id} className="inline-flex items-center gap-1">
            {idx > 0 && (
              <span
                aria-hidden
                className={`h-px transition-colors duration-200 motion-reduce:transition-none ${
                  compact ? "w-2" : "w-3"
                } ${
                  isStepDone || isCurrent
                    ? "bg-hairline-strong"
                    : "bg-hairline"
                }`}
              />
            )}
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium transition-colors duration-200 motion-reduce:transition-none ${
                isCurrent
                  ? "bg-accent-tint text-accent-fg"
                  : isStepDone
                    ? "bg-surface-raised text-fg"
                    : "text-fg-3"
              }`}
            >
              {isStepDone ? (
                <Check className="h-2.5 w-2.5 text-success-fg" strokeWidth={2.5} />
              ) : (
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 rounded-full ${
                    isCurrent ? "bg-accent" : "bg-hairline-strong"
                  }`}
                />
              )}
              <span>{step.label}</span>
            </span>
          </div>
        );
      })}
    </nav>
  );
}
