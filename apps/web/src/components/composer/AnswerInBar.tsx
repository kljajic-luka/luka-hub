import { ArrowUp, Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";
import type { BarAnswer } from "../../hooks/useBarAnswer.ts";
import { shortLine } from "../../utils/calmStatus.ts";

/**
 * The bar's edge while it holds a card's answer (ADR 0073 F72 A): which question it answers,
 * why a send did not go, and Cancel, which gives the bar back to the thread's own draft.
 */
export function AnswerEdge({ answer, placement }: { answer: BarAnswer; placement: "edge" | "dock" }) {
  return (
    <div
      data-answer-edge
      className={`flex min-h-[44px] min-w-0 flex-1 items-center gap-2 ${placement === "dock" ? "mb-1 px-3" : "min-w-[57%] pl-1"}`}
    >
      <span className="min-w-0 flex-1 truncate text-meta text-fg-2">
        {answer.error ? (
          <span role="alert">
            <span className="font-medium text-danger-fg">Not sent</span> · {answer.error}
          </span>
        ) : (
          <>
            <span className="font-medium text-fg">Answer</span> · {shortLine(answer.question)}
          </>
        )}
      </span>
      <button
        type="button"
        disabled={answer.sending}
        onClick={answer.cancel}
        aria-label={`Cancel the answer to ${answer.question}`}
        className="btn btn-ghost btn-sm min-h-[44px] shrink-0"
      >
        Cancel
      </button>
    </div>
  );
}

/**
 * The page's own bar holding a card's answer, where there is no native bar (a phone browser
 * with Calm UI). Enter sends, Escape cancels, as in the native bar.
 */
export function AnswerField({ answer, fieldClassName }: { answer: BarAnswer; fieldClassName: string }) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [answer.key]);
  const canSend = Boolean(answer.text.trim()) && !answer.sending;
  return (
    <form
      data-craft="composer"
      data-answer-field
      data-phone-editor="thread"
      data-calm="true"
      className="composer-card"
      aria-busy={answer.sending}
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) void answer.submit();
      }}
    >
      {/* No + while it holds an answer: the field takes the + column too. */}
      <div className="relative pl-2" data-calm-field="" style={{ gridColumn: "1 / 3" }}>
        <textarea
          ref={ref}
          rows={1}
          aria-label={`Your answer to ${answer.question}`}
          placeholder="Your answer"
          value={answer.text}
          onChange={(e) => answer.setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.key === "Escape") {
              e.preventDefault();
              answer.cancel();
            } else if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (canSend) void answer.submit();
            }
          }}
          className={`block max-h-[200px] min-h-[34px] w-full resize-none overflow-y-auto bg-transparent ${fieldClassName} text-fg [field-sizing:content] placeholder:text-fg-3 focus:outline-none`}
        />
      </div>
      <div data-composer-controls className="flex items-center">
        <div className="ml-auto flex shrink-0 items-center">
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send answer"
            onPointerDown={(e) => { if (e.isPrimary) e.preventDefault(); }}
            data-lit={canSend ? "true" : undefined}
            className="calm-send hit-44 press"
          >
            {answer.sending ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden /> : <ArrowUp className="h-4 w-4" strokeWidth={2.25} />}
          </button>
        </div>
      </div>
    </form>
  );
}
