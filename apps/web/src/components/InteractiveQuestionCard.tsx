import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, HelpCircle, Send, Sparkles } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { InteractiveQuestion } from "../types.ts";
import { useQuestionDraft } from "../utils/questionDrafts.ts";
import { answerRecord, formatAnswerReply, OTHER_KEY } from "../utils/questionCard.ts";
import { hapticFor } from "../utils/haptics.ts";
import { sendTargetLabel, type SendTarget } from "../utils/sendTargets.ts";
import { showNativeMenuFrom } from "../commands/nativeMenus.ts";
import { AgentIcon } from "./AgentIcon.tsx";

interface InteractiveQuestionCardProps {
  messageId: string;
  questions: InteractiveQuestion[];
  savedAnswers?: Record<string, string | string[]>;
  /** When the answers were saved; the record line shows the time. */
  answeredAt?: string;
  busy: boolean;
  onSubmitAnswers: (
    messageId: string,
    answers: Record<string, string | string[]>,
    formattedReply: string,
    /** Send and continue on this engine (ADR 0057); absent = the thread's own engine. */
    targetAgent?: string
  ) => Promise<void>;
  /**
   * The other engines the answer can go to. With any, Send becomes a split control: the
   * button sends as before, the chevron opens "Send and continue on".
   */
  sendTargets?: SendTarget[];
  /** Overrides "Send answer(s)", e.g. for Tidy up where nothing is sent to an agent. */
  submitLabel?: string;
  /** Shown left of the submit button (Tidy up puts Skip there). */
  secondaryAction?: ReactNode;
  /**
   * A card at the end of a thread (ADR 0048 C5): it carries `data-question-card`, which
   * Needs you jumps to, and takes keyboard focus when it appears and nothing is being typed.
   */
  threadCard?: boolean;
}

function focusComposer(): boolean {
  const composer = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
  if (!composer || composer.disabled) return false;
  composer.focus();
  return true;
}

/**
 * A question card (ADR 0048 C5, report 5.3 cards). Pending: an amber ring and header strip,
 * options as full-width rows with number hints, and a typed answer row, all present from the
 * first paint so nothing changes height until it is answered. Keyboard: 1–9 pick in the
 * current question, ⏎ sends, Esc goes to the composer, and any other letter goes there too
 * (type to steer). Answered: one line, "You chose: … · 11:40".
 */
export function InteractiveQuestionCard({
  messageId,
  questions,
  savedAnswers,
  answeredAt,
  busy,
  onSubmitAnswers,
  sendTargets,
  submitLabel,
  secondaryAction,
  threadCard = false
}: InteractiveQuestionCardProps) {
  const [draft, updateDraft] = useQuestionDraft(messageId);
  const selected = draft.selected;
  const customText = draft.customText;
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** The engine a Send-and-continue is going to, for the status line. */
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const cardId = useId();
  const answered = Boolean(savedAnswers && Object.keys(savedAnswers).length > 0);

  const recommendations = useMemo(
    () => questions.flatMap((q) => {
      const option = q.options.find((o) => o.recommended);
      return option ? [{ id: q.id, label: option.label }] : [];
    }),
    [questions]
  );
  const canFillRecommended = recommendations.some(({ id }) => !selected[id]?.length);

  // A card that appears while nothing is being typed takes the keyboard, so 1 and ⏎ answer it.
  // Not on touch screens: focus there would only move the page.
  useEffect(() => {
    if (!threadCard || answered) return;
    if (!window.matchMedia?.("(pointer: fine)").matches) return;
    const active = document.activeElement as HTMLElement | null;
    const emptyComposer = active instanceof HTMLTextAreaElement && active.getAttribute("aria-label") === "Message" && !active.value;
    const idle = !active || active === document.body || (active.closest("main") && !active.matches("input, textarea, select, [contenteditable]"));
    if (!emptyComposer && !idle) return;
    cardRef.current?.querySelector<HTMLButtonElement>("button[data-option]")?.focus({ preventScroll: true });
  }, []); // only when the card first appears

  if (answered && savedAnswers) {
    const record = answerRecord(questions, savedAnswers);
    const time = answeredAt ? new Date(answeredAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;
    return (
      <div
        data-craft="question-record"
        className="mt-3 flex min-w-0 items-center gap-2 text-meta text-fg-3"
        title={record.detail}
        aria-label={`Answered. ${record.detail}`}
        role="note"
      >
        <Check className="h-3.5 w-3.5 shrink-0 text-success-fg" aria-hidden />
        <span className="min-w-0 truncate">
          You chose: <span className="font-medium text-fg-2">{record.short}</span>
        </span>
        {time && <span className="shrink-0 tabular-nums">· {time}</span>}
      </div>
    );
  }

  function pick(q: InteractiveQuestion, value: string) {
    // A value is changing: the selection tick (report 4.8).
    hapticFor("question-option");
    updateDraft((prev) => {
      const current = prev.selected[q.id] ?? [];
      const nextList = q.multiSelect
        ? current.includes(value)
          ? current.filter((v) => v !== value)
          : [...current, value]
        : current.length === 1 && current[0] === value && value !== OTHER_KEY
          ? []
          : [value];
      return { ...prev, selected: { ...prev.selected, [q.id]: nextList } };
    });
  }

  function resolveAnswerForQuestion(q: InteractiveQuestion): string[] {
    const out: string[] = [];
    for (const p of selected[q.id] ?? []) {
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

  function fillRecommended() {
    if (!canFillRecommended) return;
    updateDraft((prev) => {
      const next = { ...prev.selected };
      for (const { id, label } of recommendations) {
        if (!next[id]?.length) next[id] = [label];
      }
      return { ...prev, selected: next };
    });
  }

  async function handleSubmit(target?: SendTarget) {
    if (!allAnswered || busy || submitting) return;
    const answers: Record<string, string | string[]> = {};
    for (const q of questions) {
      const vals = resolveAnswerForQuestion(q);
      answers[q.id] = q.multiSelect ? vals : vals[0];
    }
    setSubmitting(true);
    setSendingTo(target?.name ?? null);
    setSubmitError(null);
    hapticFor("question-submit");
    try {
      await onSubmitAnswers(messageId, answers, formatAnswerReply(questions, answers), target?.agent);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not send answers.");
    } finally {
      setSubmitting(false);
      setSendingTo(null);
    }
  }

  /** The question the keys act on: the one holding focus, else the first unanswered one. */
  function currentQuestionIndex(target: EventTarget | null): number {
    const group = target instanceof HTMLElement ? target.closest<HTMLElement>("[data-question-index]") : null;
    if (group) return Number(group.dataset.questionIndex);
    const open = questions.findIndex((q) => resolveAnswerForQuestion(q).length === 0);
    return open === -1 ? questions.length - 1 : open;
  }

  function focusQuestion(index: number) {
    const next = cardRef.current?.querySelector<HTMLElement>(`[data-question-index="${index}"] button[data-option]`);
    if (next) next.focus({ preventScroll: true });
    else cardRef.current?.querySelector<HTMLButtonElement>("button[data-submit]")?.focus({ preventScroll: true });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    // Keys in the Send menu (a portal, so they still bubble here) and on its chevron are theirs.
    const el = e.target instanceof Element ? e.target : null;
    if (!el || !cardRef.current?.contains(el) || el.closest("[data-send-menu]")) return;
    const inField = e.target instanceof HTMLInputElement;
    if (e.key === "Escape") {
      if (focusComposer()) e.preventDefault();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      if (allAnswered) {
        e.preventDefault();
        void handleSubmit();
      } else if (inField) {
        e.preventDefault();
        focusQuestion(currentQuestionIndex(e.target) + 1);
      }
      return; // on an option, ⏎ picks it (the button's own click)
    }
    if (inField || busy || submitting) return;
    if (/^[1-9]$/.test(e.key)) {
      const qi = currentQuestionIndex(e.target);
      const q = questions[qi];
      const n = Number(e.key);
      if (!q || n > q.options.length + 1) return;
      e.preventDefault();
      if (n === q.options.length + 1) {
        pick(q, OTHER_KEY);
        cardRef.current?.querySelector<HTMLInputElement>(`[data-question-index="${qi}"] input`)?.focus();
        return;
      }
      const label = q.options[n - 1].label;
      pick(q, label);
      const row = cardRef.current?.querySelector<HTMLElement>(`[data-question-index="${qi}"] button[data-option="${n}"]`);
      if (q.multiSelect) row?.focus({ preventScroll: true });
      else focusQuestion(qi + 1);
      return;
    }
    // Any other letter is the start of a typed reply: it goes to the composer, letter included.
    if (e.key.length === 1 && e.key !== " " && focusComposer()) {
      e.preventDefault();
      document.execCommand("insertText", false, e.key);
    }
  }

  const targets = sendTargets ?? [];

  const hint = questions.length > 0
    ? `1–${Math.min(9, Math.max(...questions.map((q) => q.options.length + 1)))} pick · ⏎ send · Esc type instead`
    : "";

  return (
    <div
      ref={cardRef}
      data-craft="question-card"
      data-question-card={threadCard ? "true" : undefined}
      tabIndex={-1}
      role="group"
      aria-label={questions.length === 1 ? "Decision needed" : `${questions.length} decisions needed`}
      onKeyDown={onKeyDown}
      className="mt-4 scroll-mt-3 overflow-hidden rounded-xl bg-surface-raised ring-1 ring-attention focus:outline-none"
    >
      <div className="flex h-10 items-center justify-between gap-2 bg-attention-tint px-4">
        <div className="flex items-center gap-2 text-meta font-semibold text-fg">
          <HelpCircle className="h-4 w-4 text-attention" aria-hidden />
          <span>{questions.length === 1 ? "Decision needed" : `${questions.length} decisions`}</span>
        </div>
        {recommendations.length > 0 && (
          <button
            type="button"
            disabled={busy || submitting}
            aria-disabled={!canFillRecommended || undefined}
            onClick={fillRecommended}
            title="Fill unanswered questions with recommended choices"
            className="btn btn-ghost btn-sm text-meta aria-disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5 text-accent-fg" aria-hidden />
            Fill recommended
          </button>
        )}
      </div>

      <div className="space-y-4 p-4">
        {questions.map((q, qIdx) => {
          const picks = selected[q.id] ?? [];
          const otherSelected = picks.includes(OTHER_KEY);
          const questionLabelId = `${cardId}-${qIdx}`;
          const otherNumber = q.options.length + 1;
          return (
            <div key={q.id} role="group" aria-labelledby={questionLabelId} data-question-index={qIdx} className="space-y-2">
              <div id={questionLabelId} className="break-words text-ui font-medium leading-snug text-fg">
                {questions.length > 1 ? `${qIdx + 1}. ` : ""}
                {q.question}
                {q.multiSelect && <span className="ml-1.5 text-caption font-normal text-fg-3">(select all that apply)</span>}
              </div>

              <div className="space-y-1.5">
                {q.options.map((opt, oIdx) => {
                  const active = picks.includes(opt.label);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      data-option={oIdx + 1}
                      disabled={busy || submitting}
                      aria-pressed={active}
                      aria-keyshortcuts={oIdx < 9 ? String(oIdx + 1) : undefined}
                      onClick={() => pick(q, opt.label)}
                      className={`flex min-h-[44px] w-full items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors motion-reduce:transition-none sm:min-h-0 ${
                        active ? "border-accent-fg bg-accent-tint" : "border-hairline bg-surface-raised hover:bg-surface-hover"
                      }`}
                    >
                      <OptionMark index={oIdx + 1} active={active} multi={Boolean(q.multiSelect)} />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="min-w-0 break-words text-ui font-medium text-fg">{opt.label}</span>
                          {opt.recommended && (
                            <span className="rounded-full bg-surface-overlay px-2 py-0.5 text-caption font-semibold text-fg hairline">
                              Recommended
                            </span>
                          )}
                        </span>
                        {opt.reason && (
                          <span className="mt-0.5 block break-words text-meta leading-snug text-fg-3">{opt.reason}</span>
                        )}
                      </span>
                    </button>
                  );
                })}

                {/* A typed answer: always there, so choosing it never grows the card. */}
                <label
                  className={`flex min-h-[44px] w-full cursor-text items-center gap-2.5 rounded-lg border px-3 transition-colors motion-reduce:transition-none sm:min-h-[40px] ${
                    otherSelected ? "border-accent-fg bg-accent-tint" : "border-hairline bg-surface-raised"
                  }`}
                >
                  <OptionMark index={otherNumber} active={otherSelected && Boolean(customText[q.id]?.trim())} multi={Boolean(q.multiSelect)} />
                  <input
                    type="text"
                    disabled={busy || submitting}
                    aria-label={`Your own answer to ${q.question}`}
                    aria-keyshortcuts={otherNumber <= 9 ? String(otherNumber) : undefined}
                    placeholder="Or type your own answer"
                    value={customText[q.id] ?? ""}
                    onFocus={() => { if (!otherSelected && !q.multiSelect) pick(q, OTHER_KEY); }}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateDraft((prev) => {
                        const current = prev.selected[q.id] ?? [];
                        const withOther = current.includes(OTHER_KEY) ? current : q.multiSelect ? [...current, OTHER_KEY] : [OTHER_KEY];
                        return {
                          selected: { ...prev.selected, [q.id]: withOther },
                          customText: { ...prev.customText, [q.id]: val }
                        };
                      });
                    }}
                    className="h-9 min-w-0 flex-1 bg-transparent text-ui text-fg placeholder:text-fg-3 focus:outline-none"
                  />
                </label>
              </div>
            </div>
          );
        })}
      </div>

      {/* One line, whatever it says: sending, an error or the key hint never move the card. */}
      <div className="flex h-12 items-center justify-between gap-3 border-t border-hairline px-4">
        <p
          role={submitError ? "alert" : "status"}
          className={`min-w-0 truncate text-meta ${submitError ? "text-danger-fg" : "text-fg-3"}`}
          title={submitError ?? undefined}
        >
          {submitError
            ? `${submitError} Your choices are still here.`
            : submitting
              ? sendingTo ? `Sending to ${sendingTo}…` : "Sending…"
              : <span className="pointer-coarse:hidden">{hint}</span>}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          {secondaryAction}
          <div className="flex items-stretch">
            <button
              type="button"
              data-submit
              disabled={!allAnswered || (busy && !submitting)}
              aria-disabled={submitting || undefined}
              onClick={() => void handleSubmit()}
              className={`btn btn-primary btn-sm min-h-[44px] sm:min-h-0 ${targets.length > 0 ? "rounded-r-none" : ""}`}
            >
              <Send className="h-3.5 w-3.5" aria-hidden />
              {submitError ? "Retry send" : submitLabel ?? (questions.length === 1 ? "Send answer" : "Send answers")}
            </button>
            {targets.length > 0 && (
              <Popover.Root>
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    data-send-menu
                    disabled={!allAnswered || busy || submitting}
                    aria-label="Send and continue on another engine"
                    title="Send and continue on another engine"
                    aria-haspopup="menu"
                    onClick={(e) => {
                      // A real menu on the Mac and the iPhone; the page's own in a browser.
                      const opened = showNativeMenuFrom(
                        e.currentTarget,
                        [
                          { label: "Send and continue on", disabled: true },
                          ...targets.map((t) => ({ label: sendTargetLabel(t), run: () => void handleSubmit(t) }))
                        ],
                        { phone: true }
                      );
                      if (opened) e.preventDefault();
                    }}
                    className="btn btn-primary btn-sm min-h-[44px] min-w-[44px] rounded-l-none border-l border-surface-canvas/30 !px-0 sm:min-h-0 sm:min-w-[30px]"
                  >
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content side="top" align="end" sideOffset={6} data-send-menu className="menu anim-pop w-64">
                    <div className="menu-label">Send and continue on</div>
                    {targets.map((t) => (
                      <Popover.Close asChild key={t.agent}>
                        <button type="button" data-send-target={t.agent} className="menu-item" onClick={() => void handleSubmit(t)}>
                          <AgentIcon agentId={t.agent} size={16} />
                          <span className="min-w-0 flex-1 truncate">{t.name}</span>
                          {t.usage && <span className="shrink-0 text-meta tabular-nums text-fg-3">{t.usage}</span>}
                        </button>
                      </Popover.Close>
                    ))}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The pick mark, with its number key on a pointer device and a plain mark on touch. */
function OptionMark({ index, active, multi }: { index: number; active: boolean; multi: boolean }) {
  return (
    <span
      aria-hidden
      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border text-caption font-medium tabular-nums ${
        multi ? "rounded-xs" : "rounded-full"
      } ${active ? "border-accent-fg bg-accent text-white" : "border-hairline-strong text-fg-3"}`}
    >
      {active ? <Check className="h-3 w-3 stroke-[3]" /> : index <= 9 ? <span className="pointer-coarse:hidden">{index}</span> : null}
    </span>
  );
}
