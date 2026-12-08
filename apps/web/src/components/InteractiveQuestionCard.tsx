import { Check, HelpCircle, Send, Sparkles } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { InteractiveQuestion } from "../types.ts";
import { useQuestionDraft } from "../utils/questionDrafts.ts";

const OTHER_KEY = "__other__";

interface InteractiveQuestionCardProps {
  messageId: string;
  questions: InteractiveQuestion[];
  savedAnswers?: Record<string, string | string[]>;
  busy: boolean;
  onSubmitAnswers: (
    messageId: string,
    answers: Record<string, string | string[]>,
    formattedReply: string
  ) => Promise<void>;
}

export function InteractiveQuestionCard({
  messageId,
  questions,
  savedAnswers,
  busy,
  onSubmitAnswers
}: InteractiveQuestionCardProps) {
  const [draft, updateDraft] = useQuestionDraft(messageId);
  const selected = draft.selected;
  const customText = draft.customText;
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const focusOtherQidRef = useRef<string | null>(null);

  const hasAnyRecommended = useMemo(
    () => questions.some((q) => q.options.some((o) => o.recommended)),
    [questions]
  );

  if (savedAnswers && Object.keys(savedAnswers).length > 0) {
    return (
      <div className="mt-4 rounded-2xl bg-[var(--bg-surface)] px-4 py-3 hairline">
        <div className="flex items-center gap-2 text-[12px] font-medium text-[var(--text-muted)]">
          <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
          <span>Answered</span>
        </div>
        <div className="mt-2 space-y-1.5">
          {questions.map((q) => {
            const ans = savedAnswers[q.id];
            const text = Array.isArray(ans) ? ans.join(", ") : ans;
            if (!text) return null;
            return (
              <div key={q.id} className="text-[13px] leading-snug">
                <span className="text-[var(--text-muted)]">{q.question} </span>
                <span className="font-medium text-[var(--text-primary)]">{text}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  function toggleOption(q: InteractiveQuestion, value: string) {
    if (value === OTHER_KEY && !(selected[q.id] ?? []).includes(OTHER_KEY)) {
      focusOtherQidRef.current = q.id;
    }
    updateDraft((prev) => {
      const current = prev.selected[q.id] ?? [];
      const nextList = q.multiSelect
        ? current.includes(value)
          ? current.filter((v) => v !== value)
          : [...current, value]
        : [value];
      return {
        ...prev,
        selected: {
          ...prev.selected,
          [q.id]: nextList
        }
      };
    });
  }

  function resolveAnswerForQuestion(q: InteractiveQuestion): string[] {
    const picks = selected[q.id] ?? [];
    const out: string[] = [];
    for (const p of picks) {
      if (p === OTHER_KEY) {
        const custom = (customText[q.id] ?? "").trim();
        if (custom) out.push(custom);
      } else {
        out.push(p);
      }
    }
    return out;
  }

  const allAnswered = questions.every((q) => resolveAnswerForQuestion(q).length > 0);

  function fillAllRecommended() {
    const next: Record<string, string[]> = {};
    for (const q of questions) {
      const rec = q.options.find((o) => o.recommended) ?? q.options[0];
      if (rec) next[q.id] = [rec.label];
    }
    updateDraft((prev) => ({
      ...prev,
      selected: { ...prev.selected, ...next }
    }));
  }

  async function handleSubmit() {
    if (!allAnswered || busy || submitting) return;
    const answers: Record<string, string | string[]> = {};
    const replyLines: string[] = [];

    questions.forEach((q, idx) => {
      const vals = resolveAnswerForQuestion(q);
      answers[q.id] = q.multiSelect ? vals : vals[0];
      const joined = vals.join(", ");
      if (questions.length === 1) {
        replyLines.push(`My choice for "${q.question}": ${joined}`);
      } else {
        replyLines.push(`${idx + 1}. ${q.question} -> ${joined}`);
      }
    });

    setSubmitting(true);
    setSubmitError(null);
    try {
      await onSubmitAnswers(messageId, answers, replyLines.join("\n"));
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not send answers.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mt-4 space-y-4 rounded-2xl bg-[var(--bg-surface)] p-4 hairline">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--text-primary)]">
          <HelpCircle className="h-4 w-4 text-[var(--accent)]" />
          <span>
            {questions.length === 1 ? "Decision needed" : `${questions.length} decisions`}
          </span>
        </div>
        {hasAnyRecommended && (
          <button
            type="button"
            disabled={busy || submitting}
            onClick={fillAllRecommended}
            className="btn btn-ghost btn-sm !h-7 text-[12px]"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
            Select recommended
          </button>
        )}
      </div>

      <div className="space-y-4">
        {questions.map((q, qIdx) => {
          const picks = selected[q.id] ?? [];
          const otherSelected = picks.includes(OTHER_KEY);
          return (
            <div key={q.id} className="space-y-2">
              <div className="text-[13.5px] font-medium leading-snug text-[var(--text-primary)]">
                {questions.length > 1 ? `${qIdx + 1}. ` : ""}
                {q.question}
                {q.multiSelect && (
                  <span className="ml-1.5 text-[11.5px] font-normal text-[var(--text-muted)]">
                    (select all that apply)
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                {q.options.map((opt) => {
                  const active = picks.includes(opt.label);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={busy || submitting}
                      onClick={() => toggleOption(q, opt.label)}
                      className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border ${
                          q.multiSelect ? "rounded-[4px]" : "rounded-full"
                        } ${
                          active
                            ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                            : "border-[var(--border-strong)]"
                        }`}
                      >
                        {active && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[13px] font-medium text-[var(--text-primary)]">
                            {opt.label}
                          </span>
                          {opt.recommended && (
                            <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-primary)] hairline">
                              Recommended
                            </span>
                          )}
                        </span>
                        {opt.reason && (
                          <span className="mt-0.5 block text-[12px] leading-snug text-[var(--text-muted)]">
                            {opt.reason}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}

                {/* Other (custom) option */}
                <div
                  className={`rounded-xl border px-3 py-2 transition-colors ${
                    otherSelected
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-card)]"
                  }`}
                >
                  <button
                    type="button"
                    disabled={busy || submitting}
                    onClick={() => toggleOption(q, OTHER_KEY)}
                    className="flex w-full items-center gap-2.5 text-left"
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center border ${
                        q.multiSelect ? "rounded-[4px]" : "rounded-full"
                      } ${
                        otherSelected
                          ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                          : "border-[var(--border-strong)]"
                      }`}
                    >
                      {otherSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </span>
                    <span className="text-[13px] text-[var(--text-secondary)]">Other (type custom)</span>
                  </button>
                  {otherSelected && (
                    <input
                      ref={(el) => {
                        if (el && focusOtherQidRef.current === q.id) {
                          focusOtherQidRef.current = null;
                          el.focus();
                        }
                      }}
                      type="text"
                      disabled={busy || submitting}
                      placeholder="Type your answer…"
                      value={customText[q.id] ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateDraft((prev) => ({
                          ...prev,
                          customText: { ...prev.customText, [q.id]: val }
                        }));
                      }}
                      className="field mt-2"
                    />
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {submitting && <p role="status" className="sr-only">Sending answers to the hub</p>}
      {submitError && (
        <p role="alert" className="break-words text-[13px] text-[var(--status-err)]">
          {submitError} Your choices are still here.
        </p>
      )}
      <div className="flex justify-end pt-1">
        <button
          type="button"
          disabled={!allAnswered || (busy && !submitting)}
          aria-disabled={submitting || undefined}
          onClick={() => void handleSubmit()}
          className="btn btn-primary btn-sm"
        >
          <Send className="h-3.5 w-3.5" />
          {submitting ? "Sending…" : submitError ? "Retry send" : questions.length === 1 ? "Send answer" : "Send answers"}
        </button>
      </div>
    </div>
  );
}
