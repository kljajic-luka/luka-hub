import { AlertTriangle, Loader2, RotateCcw, Sparkles, Undo2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { InteractiveQuestion } from "../types.ts";
import { formatTidyElapsed, tidyWorkingLine, type TidyState } from "../utils/promptTidy.ts";
import { InteractiveQuestionCard } from "./InteractiveQuestionCard.tsx";

interface TidyPanelProps {
  state: Exclude<TidyState, { phase: "idle" }>;
  onCancel: () => void;
  onRetry: () => void;
  onClose: () => void;
  onToggle: () => void;
  onUndo: () => void;
  onAnswer: (questions: InteractiveQuestion[], answers: Record<string, string | string[]>) => Promise<void>;
  onSkipQuestions: () => void;
}

const chip =
  "mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-1.5 text-[12.5px] text-[var(--text-secondary)] anim-rise";
const smallBtn = "btn btn-sm hit-44 !h-7 !px-2.5 !text-[12px]";

function Elapsed({ since, stage }: { since: number; stage: "first" | "answers" }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const ms = now - since;
  return (
    <>
      <span className="min-w-0 flex-1 truncate">{tidyWorkingLine(stage, ms)}</span>
      <span className="shrink-0 tabular-nums text-[var(--text-muted)]" aria-hidden>
        {formatTidyElapsed(ms)}
      </span>
    </>
  );
}

function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} className="btn-icon btn-icon-sm !h-7 !w-7 shrink-0" onClick={onClick}>
      <X className="h-3.5 w-3.5" />
    </button>
  );
}

/** The Tidy up strip above the composer: working, questions, result, error, cancelled. */
export function TidyPanel({ state, onCancel, onRetry, onClose, onToggle, onUndo, onAnswer, onSkipQuestions }: TidyPanelProps) {
  if (state.phase === "working") {
    return (
      <div className={chip}>
        <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--text-muted)]" />
        <Elapsed since={state.startedAt} stage={state.stage} />
        <button type="button" className={smallBtn} onClick={onCancel}>
          Cancel
        </button>
      </div>
    );
  }

  if (state.phase === "questions") {
    return (
      <section
        aria-label="Tidy up questions"
        className="mb-2 max-h-[min(55vh,520px)] overflow-y-auto overscroll-contain px-0.5 pt-1 anim-rise"
      >
        <div className="flex items-start gap-2 px-1">
          <Sparkles aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <div className="min-w-0 flex-1">
            <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">
              {state.questions.length === 1 ? "One thing before Tidy up writes it" : `${state.questions.length} things before Tidy up writes it`}
            </h2>
            <p className="text-[12px] leading-snug text-[var(--text-muted)]">
              Asked by {state.agentName}. Skip and they go in the prompt as open questions.
            </p>
          </div>
          <CloseButton label="Cancel Tidy up" onClick={onCancel} />
        </div>
        <InteractiveQuestionCard
          messageId={`tidy-${state.token}`}
          questions={state.questions}
          busy={false}
          submitLabel="Write the prompt"
          onSubmitAnswers={(_id, answers) => onAnswer(state.questions, answers)}
          secondaryAction={
            <button type="button" className="btn btn-ghost btn-sm min-h-[44px] sm:min-h-0" onClick={onSkipQuestions}>
              Skip questions
            </button>
          }
        />
      </section>
    );
  }

  if (state.phase === "done") {
    const { result, showing } = state;
    const secs = result.durationMs ? ` · ${Math.max(1, Math.round(result.durationMs / 1000))} s` : "";
    return (
      <div className="mb-2 anim-rise">
        <div className={`${chip} !mb-0`}>
          <Sparkles aria-hidden className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <span className="min-w-[12rem] flex-1 truncate">
            {state.editedMeanwhile
              ? "You kept typing, so your text stays. The tidied version doesn't have your newest words."
              : showing === "tidied"
                ? `Tidied by ${result.agentName}${secs}. Edit it freely.`
                : `Showing your original. Tidied by ${result.agentName}.`}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {state.editedMeanwhile && (
              <button type="button" className={smallBtn} onClick={onRetry}>
                <RotateCcw aria-hidden className="h-3 w-3" />
                Tidy again
              </button>
            )}
            <div className="segmented shrink-0" role="group" aria-label="Which version is in the box">
              <button type="button" aria-pressed={showing === "original"} data-active={showing === "original"} onClick={showing === "original" ? undefined : onToggle}>
                Original
              </button>
              <button type="button" aria-pressed={showing === "tidied"} data-active={showing === "tidied"} onClick={showing === "tidied" ? undefined : onToggle}>
                Tidied
              </button>
            </div>
            <button type="button" className={smallBtn} onClick={onUndo} title="Put back the text from before Tidy up">
              <Undo2 aria-hidden className="h-3 w-3" />
              Undo
            </button>
            <CloseButton label="Close Tidy up and keep this text" onClick={onClose} />
          </div>
        </div>
        {result.warnings.length > 0 && (
          <ul role="note" className="mt-1 space-y-0.5 px-1 text-[12px] leading-snug text-[var(--status-warn)]">
            {result.warnings.map((w) => (
              <li key={w} className="flex gap-1.5">
                <AlertTriangle aria-hidden className="mt-0.5 h-3 w-3 shrink-0" />
                <span className="min-w-0 break-words">{w}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  const isError = state.phase === "error";
  return (
    <div className={chip}>
      {isError ? (
        <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0 text-[var(--status-warn)]" />
      ) : (
        <X aria-hidden className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
      )}
      <span className="min-w-0 flex-1 break-words">
        {isError ? `Couldn't tidy: ${state.message.replace(/\s*Your text is unchanged\.?$/, "").replace(/[.\s]+$/, "")}. Your text is unchanged.` : "Tidy up cancelled. Your text is unchanged."}
      </span>
      <button type="button" className={smallBtn} onClick={onRetry}>
        <RotateCcw aria-hidden className="h-3 w-3" />
        {isError ? "Try again" : "Tidy again"}
      </button>
      <CloseButton label="Dismiss" onClick={onClose} />
    </div>
  );
}
