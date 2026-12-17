import * as Popover from "@radix-ui/react-popover";
import { ArrowRight, Check, ChevronDown, ChevronUp, HelpCircle, Send } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { InteractiveQuestion } from "../types.ts";
import { useQuestionDraft } from "../utils/questionDrafts.ts";
import { fillBlanks, formatAnswerReply, OTHER_KEY, ownAnswerName, resolvedChoices, withOwnAnswer } from "../utils/questionCard.ts";
import type { BarAnswerHost } from "../hooks/useBarAnswer.ts";
import { hapticFor } from "../utils/haptics.ts";
import { sendTargetLabel, type SendTarget } from "../utils/sendTargets.ts";
import { showNativeMenuFrom } from "../commands/nativeMenus.ts";
import { AgentIcon } from "./AgentIcon.tsx";

interface InteractiveQuestionCardProps {
  messageId: string;
  questions: InteractiveQuestion[];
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
  /** The thread the card is in: a borrowed bar answers this card in this thread only. */
  threadId?: string;
  /**
   * On a phone, "Write my own answer" borrows the message bar (ADR 0073 F72 A): no field in
   * the card, so no second keyboard bar and no page pan. Absent on the Mac.
   */
  answerInBar?: BarAnswerHost;
}

function focusComposer(): boolean {
  const composer = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
  if (!composer || composer.disabled) return false;
  composer.focus();
  return true;
}

/** Tidy keeps its stacked form. A thread uses one decision at a time and an explicit review. */
export function InteractiveQuestionCard({
  messageId,
  questions,
  busy,
  onSubmitAnswers,
  sendTargets,
  submitLabel,
  secondaryAction,
  threadCard = false,
  threadId,
  answerInBar
}: InteractiveQuestionCardProps) {
  const [draft, updateDraft] = useQuestionDraft(messageId);
  const selected = draft.selected;
  const customText = draft.customText;
  const [folded, setFolded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const cardId = useId();

  const batch = threadCard && questions.length > 1;
  const choices = questions.map(q => resolvedChoices(q, draft));
  const missing = choices.findIndex(values => values.length === 0);
  const allAnswered = missing < 0;
  const index = batch ? Math.max(0, questions.findIndex(q => q.id === draft.position?.questionId)) : 0;
  const review = batch && draft.position?.screen === "review";
  const editing = batch && draft.position?.screen === "edit";
  const [jump, setJump] = useState(false);
  const current = questions[index];
  const disabled = busy || submitting;
  const canFill = questions.some((q, i) => !choices[i].length && !customText[q.id]?.trim() && q.options.some(o => o.recommended));
  const focusNext = useRef(false);
  const submitLock = useRef(false);
  const reviewScroll = useRef(0);
  const lastTap = useRef<{ x: number; y: number; at: number } | null>(null);

  function navigate(to: number, edit = false) {
    const keyboard = document.documentElement.dataset.input === "keyboard";
    if (!edit && to >= 0) reviewScroll.current = 0;
    focusNext.current = keyboard || !!cardRef.current?.contains(document.activeElement);
    setJump(false);
    updateDraft(prev => ({
      ...prev,
      position: { questionId: (questions[to] ?? current).id, screen: to < 0 ? "review" : edit ? "edit" : "question" }
    }));
  }

  function toggleJump() {
    if (review && !jump) reviewScroll.current = cardRef.current?.querySelector("[data-review]")?.scrollTop ?? 0;
    focusNext.current = true;
    setJump(!jump);
  }

  function advance() {
    navigate(editing || index === questions.length - 1 ? -1 : index + 1);
  }

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const list = el.querySelector<HTMLElement>("[data-review]");
    if (review && !jump && list) list.scrollTop = reviewScroll.current;
    if (!focusNext.current) return;
    focusNext.current = false;
    const target = jump ? "[data-jump]" : review ? "[data-review]" : "[data-option]";
    const selected = jump && el.querySelector<HTMLElement>("[data-jump][aria-current=step]");
    if (selected && selected.parentElement) selected.parentElement.scrollTop = selected.offsetTop - selected.parentElement.offsetTop;
    (selected || el.querySelector<HTMLElement>(target) || el).focus({ preventScroll: true });
  }, [index, review, jump, folded]);

  // A card that appears while nothing is being typed takes the keyboard, so 1 and ⏎ answer it.
  // Not on touch screens: focus there would only move the page.
  useEffect(() => {
    if (!threadCard) return;
    if (!window.matchMedia?.("(pointer: fine)").matches) return;
    if (Object.keys(draft.customText).length || Object.keys(draft.selected).length) return;
    const main = cardRef.current?.closest("main");
    if (main?.parentElement?.querySelector('[aria-label="Jump to latest"]')) return;
    const active = document.activeElement as HTMLElement | null;
    const emptyComposer = active instanceof HTMLTextAreaElement && active.getAttribute("aria-label") === "Message" && !active.value;
    const idle = !active || active === document.body || active === main;
    if (!emptyComposer && !idle) return;
    cardRef.current?.querySelector<HTMLButtonElement>("button[data-option]")?.focus({ preventScroll: true });
  }, []); // only when the card first appears

  function pick(q: InteractiveQuestion, value: string) {
    // A value is changing: the selection tick (report 4.8).
    hapticFor("question-option");
    updateDraft((prev) => {
      const current = prev.selected[q.id] ?? [];
      const nextList = q.multiSelect
        ? current.includes(value)
          ? current.filter((v) => v !== value)
          : [...current, value]
        : !threadCard && current.length === 1 && current[0] === value && value !== OTHER_KEY
          ? []
          : [value];
      return { ...prev, selected: { ...prev.selected, [q.id]: nextList } };
    });
  }

  function choose(q: InteractiveQuestion, label: string) {
    // Picking an option instead: the bar goes back to the thread's draft.
    if (barTicket.current !== null && holding(q)) releaseBar?.(barTicket.current);
    pick(q, label);
    if (batch && !q.multiSelect) advance();
  }

  function fillRecommended() {
    if (!canFill) return;
    updateDraft(prev => fillBlanks(questions, prev));
    if (!batch) return;
    if (review) cardRef.current?.querySelector<HTMLElement>("[data-review]")?.focus({ preventScroll: true });
    else navigate(-1);
  }

  /** Sends the card. Resolves to why it did not go, or null once the hub took it. */
  async function handleSubmit(target?: SendTarget): Promise<string | null> {
    if (batch && !review) return "Review the answers first.";
    if (!allAnswered) return "Choose the missing answers first.";
    if (disabled || submitLock.current) return "Already sending.";
    submitLock.current = true;
    const answers = Object.fromEntries(questions.map((q, i) => [q.id, q.multiSelect ? choices[i] : choices[i][0]]));
    setSubmitting(true);
    setSendingTo(target?.name ?? null);
    setSubmitError(null);
    hapticFor("question-submit");
    try {
      await onSubmitAnswers(messageId, answers, formatAnswerReply(questions, answers), target?.agent);
      return null;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not send answers.";
      setSubmitError(message);
      return message;
    } finally {
      submitLock.current = false;
      setSubmitting(false);
      setSendingTo(null);
    }
  }

  // Answer in the bar (ADR 0073 F72 A). The bar holds one question of this card at a time.
  const inBar = threadCard && threadId && answerInBar ? answerInBar : null;
  const barTicket = useRef<number | null>(null);
  const holding = (q: InteractiveQuestion) =>
    Boolean(inBar?.holder && inBar.holder.messageId === messageId && inBar.holder.questionId === q.id);
  // The bar's send acts on the card as it is now: a batch moves on, one question sends.
  const fromBar = useRef<() => Promise<string | null>>(async () => null);
  fromBar.current = async () => {
    if (!batch) return handleSubmit();
    if (!choices[index]?.length) return "Write an answer first.";
    advance();
    return null;
  };
  function focusOwnAnswer(questionId: string) {
    cardRef.current?.querySelector<HTMLElement>(`[data-own-answer="${CSS.escape(questionId)}"]`)?.focus({ preventScroll: true });
  }
  function borrowBar(q: InteractiveQuestion) {
    if (!inBar || !threadId || disabled) return;
    // Words already written for it are the pick again.
    if (customText[q.id]?.trim() && !selected[q.id]?.includes(OTHER_KEY)) pick(q, OTHER_KEY);
    barTicket.current = inBar.borrow({
      threadId, messageId, questionId: q.id, question: q.question, multiSelect: Boolean(q.multiSelect),
      submit: () => fromBar.current(),
      onCancel: () => focusOwnAnswer(q.id)
    });
  }
  const releaseBar = inBar?.release;
  // Another question on screen, or the card is gone (answered, replaced, left): the bar goes back.
  const shownQuestion = current?.id;
  const holdsShown = current ? holding(current) : false;
  useEffect(() => {
    const ticket = barTicket.current;
    if (ticket === null || !releaseBar) return;
    return () => {
      barTicket.current = null;
      releaseBar(ticket);
    };
  }, [releaseBar, shownQuestion, review, folded, holdsShown]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing || e.defaultPrevented) return;
    // Keys in the Send menu (a portal, so they still bubble here) and on its chevron are theirs.
    const el = e.target instanceof Element ? e.target : null;
    if (!el || !cardRef.current?.contains(el) || el.closest("[data-send-menu]")) return;
    const field = e.target instanceof HTMLInputElement;
    if (e.key === "Escape") {
      e.stopPropagation();
      if (focusComposer()) e.preventDefault();
      return;
    }
    if (e.repeat && /^(Enter| |[1-9])$/.test(e.key) && (!field || e.key === "Enter")) {
      e.preventDefault();
      return;
    }
    if (disabled || folded || jump) return;
    const group = (e.target as HTMLElement).closest<HTMLElement>("[data-question-index]");
    const i = threadCard ? index : group ? Number(group.dataset.questionIndex) : Math.max(0, missing);
    const q = questions[i];
    if (e.key === "Enter" && !e.shiftKey) {
      if (review && (e.target as HTMLElement).matches("[data-review]")) {
        e.preventDefault();
        void handleSubmit();
      } else if (field || group) {
        if (batch && choices[i].length && (field || q.multiSelect)) {
          e.preventDefault();
          advance();
        } else if (!threadCard && allAnswered) {
          e.preventDefault();
          void handleSubmit();
        } else if (field) {
          e.preventDefault();
          cardRef.current?.querySelector<HTMLElement>(threadCard ? "[data-submit]" : `[data-question-index="${i + 1}"] [data-option]`)?.focus();
        }
      }
      return;
    }
    if (field) return;
    if (/^[1-9]$/.test(e.key)) {
      if (review || (!group && e.target !== cardRef.current)) return;
      const n = Number(e.key);
      if (!q || n > q.options.length + 1) return;
      e.preventDefault();
      const parent = cardRef.current?.querySelector<HTMLElement>(`[data-question-index="${i}"]`);
      if (n > q.options.length) {
        if (customText[q.id]?.trim() && !selected[q.id]?.includes(OTHER_KEY)) pick(q, OTHER_KEY);
        parent?.querySelector("input")?.focus();
      } else {
        choose(q, q.options[n - 1].label);
        if (!threadCard && !q.multiSelect) cardRef.current?.querySelector<HTMLElement>(`[data-question-index="${i + 1}"] [data-option]`)?.focus();
        else if (!batch || q.multiSelect) parent?.querySelector<HTMLElement>(`[data-option="${n}"]`)?.focus({ preventScroll: true });
      }
      return;
    }
    // Any other letter is the start of a typed reply: it goes to the composer, letter included.
    if (e.key.length === 1 && e.key !== " " && focusComposer()) {
      e.preventDefault();
      document.execCommand("insertText", false, e.key);
    }
  }

  const count = questions.length;
  const reviewing = review || jump;
  const position = index + 1;
  const progress = review ? choices.filter(v => v.length).length : position;
  const action = batch && !review ? (editing || position === count ? "Review" : "Next") :
    submitError ? "Retry send" : submitLabel ?? (batch ? "Send answers" : "Send answer");
  const canAct = batch && !review ? choices[index]?.length : allAnswered;
  // The chevron sits beside a button that sends, never beside Next or Review.
  const targets = batch && !review ? [] : sendTargets ?? [];
  const status = jump ? "All questions" : review ? `Review answers. ${progress} of ${count} answered.`
    : batch ? `Decision ${position} of ${count}. ${current.question}` : "";

  return (
    <div
      ref={cardRef}
      data-craft="question-card"
      data-question-card={threadCard ? "true" : undefined}
      tabIndex={-1}
      role="group"
      aria-label={questions.length === 1 ? "Decision needed" : `${questions.length} decisions needed`}
      onKeyDown={onKeyDown}
      onClickCapture={event => {
        if (!threadCard || !event.detail) return;
        const prev = lastTap.current;
        const now = performance.now();
        const { clientX: x, clientY: y } = event;
        // A fast second tap can land on a new control under the same fingertip.
        if (prev && now - prev.at < 350 && Math.hypot(x - prev.x, y - prev.y) < 24 &&
            (event.target as Element).closest("[data-submit], button[data-send-menu]")) {
          event.preventDefault();
          event.stopPropagation();
        }
        lastTap.current = { x, y, at: now };
      }}
      className={`mt-3 scroll-mt-3 touch-manipulation rounded-xl focus:outline-none ${folded ? "" : "bg-surface-raised hairline"}`}
    >
      <div className="flex min-h-[44px] items-center gap-1 px-3 text-meta font-medium">
        <HelpCircle className="mr-1 size-4 shrink-0 text-attention" aria-hidden />
        <span className="mr-auto text-fg-2">{folded ? "Decision needed" : review ? "Review" : threadCard ? "Decision" : "Questions"}</span>
        {batch && !folded && (
          <button type="button" className="flex min-h-[44px] items-center gap-1 rounded-md px-2 tabular-nums text-fg-2 hover:text-fg"
            aria-expanded={jump} aria-label={`Questions, ${progress} of ${count}`}
            onClick={toggleJump}>
            {progress} of {count}
            <ChevronDown className={`size-3.5 ${jump ? "rotate-180" : ""}`} />
          </button>
        )}
        {threadCard && (
          <button type="button" aria-label={folded ? "Resume decisions" : "Collapse decisions"} aria-expanded={!folded}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-md text-fg-2 hover:text-fg"
            onClick={() => { setFolded(!folded); setJump(false); }}>
            {folded ? <>Resume <ChevronDown className="size-4" /></> : <ChevronUp className="size-4" />}
          </button>
        )}
        {!threadCard && questions.some(q => q.options.some(o => o.recommended)) && <button type="button" disabled={disabled || !canFill} className="btn btn-ghost btn-sm" onClick={fillRecommended}>Fill recommended</button>}
      </div>

      <div className="activity-body" data-expanded={!folded} inert={folded}>
        <div className="min-h-0 overflow-hidden">
        <span role="status" aria-atomic="true" className="sr-only">{status}</span>
        {reviewing ? (
          <div key={jump ? "list" : "review"} tabIndex={-1} data-review aria-label={jump ? "All questions" : "Review answers"} role="group" className="thin-scroll scroll-chain mx-2 max-h-[46dvh] overflow-y-auto rounded-lg">
            {questions.map((q, i) => (
              <button type="button" key={q.id} data-jump disabled={disabled} aria-current={jump && i === index ? "step" : undefined}
                onClick={e => {
                  if (review) reviewScroll.current = e.currentTarget.parentElement?.scrollTop ?? 0;
                  navigate(i, review);
                }}
                className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-meta text-fg-2 hover:bg-surface-hover aria-current:bg-surface-hover">
                <span className="w-5 shrink-0 text-center tabular-nums text-fg-3">{i + 1}</span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <span className="block truncate" title={q.question}>{q.question}</span>
                  {choices[i].length ? <span className="block font-medium text-fg">{choices[i].join(", ")}</span>
                    : <span className="text-attention">Unanswered</span>}
                </span>
                <span className="text-accent-fg">{choices[i].length ? "Edit" : "Choose"}</span>
              </button>
            ))}
          </div>
        ) : (
        <div className="space-y-4 px-3 pb-2">
          {questions.map((q, qIdx) => {
            if (threadCard && qIdx !== index) return null;
            const picks = selected[q.id] ?? [];
            const otherSelected = picks.includes(OTHER_KEY);
            const questionLabelId = `${cardId}-${qIdx}`;
            const otherNumber = q.options.length + 1;
            return (
              <div key={q.id} role="group" aria-labelledby={questionLabelId} data-question-index={qIdx} className="space-y-2">
                <div id={questionLabelId} className="pb-1 text-base font-medium leading-snug text-fg [overflow-wrap:anywhere]">
                  {!threadCard && questions.length > 1 ? `${qIdx + 1}. ` : ""}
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
                        onClick={() => choose(q, opt.label)}
                        className={`flex min-h-[44px] w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors motion-reduce:transition-none ${
                          active ? "border-accent-fg bg-accent-tint" : "border-hairline bg-surface-raised hover:bg-surface-hover"
                        }`}
                      >
                        <OptionMark index={oIdx + 1} active={active} multi={Boolean(q.multiSelect)} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="min-w-0 [overflow-wrap:anywhere] text-ui font-medium text-fg">{opt.label}</span>
                            {opt.recommended && (
                              <span className="rounded-full text-caption font-medium text-accent-fg">
                                Recommended
                              </span>
                            )}
                          </span>
                          {opt.reason && (
                            <span className="mt-0.5 block text-meta leading-snug text-fg-2 [overflow-wrap:anywhere]">{opt.reason}</span>
                          )}
                        </span>
                      </button>
                    );
                  })}

                  {/* A typed answer: always there, so choosing it never grows the card. */}
                  {inBar ? (
                    <button
                      type="button"
                      data-own-answer={q.id}
                      disabled={busy || submitting}
                      // A plain button: it opens the bar, it does not toggle. The name says whether it is the pick.
                      aria-label={ownAnswerName({ text: customText[q.id] ?? "", question: q.question, chosen: otherSelected, held: holding(q) })}
                      onClick={() => borrowBar(q)}
                      className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors motion-reduce:transition-none ${
                        holding(q) || otherSelected ? "border-accent-fg bg-accent-tint" : "border-hairline bg-surface-raised"
                      }`}
                    >
                      <OptionMark index={otherNumber} active={otherSelected && Boolean(customText[q.id]?.trim())} multi={Boolean(q.multiSelect)} />
                      <span className={`min-w-0 flex-1 [overflow-wrap:anywhere] text-ui ${customText[q.id]?.trim() ? "font-medium text-fg" : "text-fg-3"}`}>
                        {customText[q.id]?.trim() || "Write my own answer"}
                      </span>
                      {holding(q) && <span className="shrink-0 text-caption font-medium text-accent-fg">In the message bar</span>}
                    </button>
                  ) : (
                  <label
                    className={`flex min-h-[44px] w-full cursor-text items-center gap-2.5 rounded-lg border px-2.5 transition-colors motion-reduce:transition-none focus-within:border-accent-fg ${
                      otherSelected ? "border-accent-fg bg-accent-tint" : "border-hairline bg-surface-raised"
                    }`}
                  >
                    <OptionMark index={otherNumber} active={otherSelected && Boolean(customText[q.id]?.trim())} multi={Boolean(q.multiSelect)} />
                    <input
                      type="text"
                      disabled={busy || submitting}
                      aria-label={`Your own answer to ${q.question}`}
                      aria-keyshortcuts={otherNumber <= 9 ? String(otherNumber) : undefined}
                      placeholder="Write my own answer"
                      value={customText[q.id] ?? ""}
                      onClick={() => { if (!otherSelected && customText[q.id]?.trim()) pick(q, OTHER_KEY); }}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateDraft((prev) => withOwnAnswer(prev, q, val));
                      }}
                      className="h-9 min-w-0 flex-1 bg-transparent text-base sm:text-ui text-fg placeholder:text-fg-3 focus:outline-none"
                    />
                  </label>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        )}

        {submitError && <p role="alert" className="px-3 text-meta text-danger-fg">{submitError}</p>}
        <div className="flex min-h-14 flex-wrap items-center justify-between gap-1 px-3 pb-1">
          {jump ? (
            <button type="button" className="btn btn-ghost min-h-[44px]" onClick={toggleJump}>Back</button>
          ) : batch && canFill ? (
            <button type="button" className="min-h-[44px] rounded-md text-meta font-medium text-accent-fg hover:underline"
              disabled={disabled} onClick={fillRecommended}>Fill recommended</button>
          ) : batch && !review && index > 0 ? (
            <button type="button" className="btn btn-ghost min-h-[44px]" onClick={() => navigate(editing ? -1 : index - 1)}>Back</button>
          ) : <span className="hidden text-meta text-fg-3 sm:pointer-fine:inline">
            {review ? (allAnswered ? "Enter to send" : "Choose the missing answers") : "Number to pick · Esc to type"}
          </span>}
          <div className="ml-auto flex items-center gap-2">
            {secondaryAction}
            {jump ? <button type="button" className="btn btn-ghost min-h-[44px]" onClick={() => navigate(-1)}>Review</button> :
            <div className="flex items-stretch">
              <button
                type="button"
                data-submit
                disabled={!canAct || disabled}
                onClick={() => batch && !review ? advance() : void handleSubmit()}
                className={`btn btn-primary min-h-[44px] sm:pointer-fine:min-h-9 ${targets.length > 0 ? "rounded-r-none" : ""}`}
              >
                {submitting ? (sendingTo ? `Sending to ${sendingTo}…` : "Sending…") : action}
                {batch && !review ? <ArrowRight className="size-3.5" aria-hidden /> : <Send className="size-3.5" aria-hidden />}
              </button>
              {targets.length > 0 && (
                <Popover.Root>
                  <Popover.Trigger asChild>
                    <button
                      type="button"
                      data-send-menu
                      disabled={!canAct || disabled}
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
                      className="btn btn-primary min-h-[44px] min-w-[44px] rounded-l-none border-l border-surface-canvas/30 !px-0 sm:pointer-fine:min-h-9 sm:pointer-fine:min-w-[30px]"
                    >
                      <ChevronDown className="size-3.5" aria-hidden />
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
            </div>}
          </div>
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
