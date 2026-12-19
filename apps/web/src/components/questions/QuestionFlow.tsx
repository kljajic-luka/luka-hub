import * as Popover from "@radix-ui/react-popover";
import { ArrowRight, Check, ChevronDown, ChevronLeft, ChevronUp, HelpCircle, Loader2, Send, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { InteractiveQuestion } from "../../types.ts";
import { useQuestionDraft } from "../../utils/questionDrafts.ts";
import { AnswerNotStored, NOT_STORED, replyPanelNote, type ReplyCheck } from "../../utils/replyArrival.ts";
import { answerOf, cardPayload, fillBlanks, formatAnswerReply, ownAnswerName, withOwnAnswer } from "../../utils/questionCard.ts";
import type { BarAnswerHost } from "../../hooks/useBarAnswer.ts";
import { hapticFor } from "../../utils/haptics.ts";
import { sendTargetLabel, type SendTarget } from "../../utils/sendTargets.ts";
import { showNativeMenuFrom } from "../../commands/nativeMenus.ts";
import { AgentIcon } from "../AgentIcon.tsx";
import { QuestionMic, type QuestionMicControl } from "./QuestionMic.tsx";

/** More options than this get a filter above them (ADR 0079 decision 4). */
export const FILTER_FROM = 7;

interface QuestionSubmit {
  (answers: Record<string, string | string[]>, formattedReply: string, targetAgent: string | undefined, notes: Record<string, string>): Promise<void>;
}

export interface QuestionFlowProps {
  messageId: string;
  questions: InteractiveQuestion[];
  /** `inline`: the card in the thread. `dock`: the Reply panel beside the dock. Same draft, same send. */
  variant: "inline" | "dock";
  /** Where the answers go, named in the header: "Decision" in the thread, "Project / Thread" in Reply. */
  heading: string;
  busy: boolean;
  onSubmit: QuestionSubmit;
  /** The other engines the answer can continue on (ADR 0057); the chevron beside Send. */
  sendTargets?: SendTarget[];
  /** The thread the card is in: a borrowed bar answers this card in this thread only. */
  threadId?: string;
  /** On a phone, the words go through the message bar (ADR 0073 F72 A); no field in the card. */
  answerInBar?: BarAnswerHost;
  /** Reply only: closes the panel and keeps the draft. */
  onClose?: () => void;
  /** Named by the message bar's microphone while this one records: "a question", "Reply". */
  micPlace?: string;
  /** Takes the keyboard when it first appears and nothing else has it. */
  autoFocus?: boolean;
  /**
   * The card in the thread after a send the hub never acknowledged (ADR 0079 decision 3):
   * `checking` and `failed` hold the options and Send back until the thread says where the answer
   * went; `missing`: it never arrived, so the picks stay with a word that nothing was stored.
   */
  check?: ReplyCheck | null;
  /** Reads the thread again after a failed check; never sends. */
  onRetryCheck?: () => void;
}

function focusComposer(): boolean {
  const composer = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');
  if (!composer || composer.disabled) return false;
  composer.focus();
  return true;
}

/**
 * One question at a time, in the thread and in Reply (ADR 0079 decision 4). Options with the
 * model's reasons and its recommendation, a filter for a long list, and a field and microphone
 * that stay after a pick: words beside a pick are a note, words alone are the answer. The count
 * opens the review; a batch is sent from the review only. Nothing moves on by itself.
 */
export function QuestionFlow({
  messageId,
  questions,
  variant,
  heading,
  busy,
  onSubmit,
  sendTargets,
  threadId,
  answerInBar,
  onClose,
  micPlace = "a question",
  autoFocus = false,
  check = null,
  onRetryCheck
}: QuestionFlowProps) {
  const [draft, updateDraft] = useQuestionDraft(messageId);
  const dock = variant === "dock";
  const [folded, setFolded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  /** Why the last Send did not go; `calm`: the hub was checked and holds nothing, so no alarm. */
  const [submitError, setSubmitError] = useState<{ text: string; calm: boolean } | null>(null);
  const [filter, setFilter] = useState("");
  const [micPhase, setMicPhase] = useState<QuestionMicControl["phase"]>("idle");
  const micBusy = micPhase !== "idle";
  const [micError, setMicError] = useState<string | null>(null);
  /** Dictated words just arrived in this question: the hint says they can be edited. */
  const [dictated, setDictated] = useState<string | null>(null);
  const micControl = useRef<QuestionMicControl | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const baseId = useId();
  const retryRef = useRef<HTMLButtonElement>(null);
  /** One press, one answer: while an unconfirmed send is checked nothing here can send it again. */
  const held = check === "checking" || check === "failed";
  // The Send that was pressed is gone: Retry takes the keyboard unless something else has it.
  useEffect(() => {
    if (check !== "failed") return;
    const active = document.activeElement;
    if (!active || active === document.body || rootRef.current?.contains(active)) retryRef.current?.focus({ preventScroll: true });
  }, [check]);
  // The microphone is disabled while it starts and transcribes, so a failure leaves the keyboard
  // nowhere: Esc and typing would stop working. The field, with the typed words, takes it back.
  useEffect(() => {
    if (!micError) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body) fieldRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [micError]);

  const count = questions.length;
  const batch = count > 1;
  const states = questions.map((q) => answerOf(q, draft));
  const answered = states.map((s) => s.choices.length > 0);
  const answeredCount = answered.filter(Boolean).length;
  const firstMissing = answered.indexOf(false);
  const complete = firstMissing < 0;
  const index = Math.max(0, questions.findIndex((q) => q.id === draft.position?.questionId));
  const screen = batch ? (draft.position?.screen ?? "question") : "question";
  const review = screen === "review";
  const editing = screen === "edit";
  const current = questions[index]!;
  const disabled = busy || submitting || held;
  const canFill = questions.some((q, i) => !answered[i] && q.options.some((o) => o.recommended));
  const focusNext = useRef<"option" | "review" | "field" | null>(null);
  const submitLock = useRef(false);
  const lastTap = useRef<{ x: number; y: number; at: number } | null>(null);

  // A new question starts unfiltered.
  useEffect(() => setFilter(""), [current.id, review]);

  function navigate(to: number | "review", edit = false) {
    // A recording belongs to the question on screen: stay there until its words are in.
    if (micBusy) return;
    const keyboard = document.documentElement.dataset.input === "keyboard";
    if (keyboard || rootRef.current?.contains(document.activeElement)) focusNext.current = to === "review" ? "review" : "option";
    updateDraft((prev) => ({
      ...prev,
      position: to === "review"
        ? { questionId: current.id, screen: "review" }
        : { questionId: questions[to]!.id, screen: edit ? "edit" : "question" }
    }));
  }

  useLayoutEffect(() => {
    const el = rootRef.current;
    const target = focusNext.current;
    focusNext.current = null;
    if (!el || !target) return;
    const found = target === "review" ? el.querySelector<HTMLElement>("[data-review]")
      : target === "field" ? fieldRef.current
      : el.querySelector<HTMLElement>("button[data-option][aria-pressed=true]") ?? el.querySelector<HTMLElement>("button[data-option]") ?? fieldRef.current;
    (found ?? el).focus({ preventScroll: true });
  }, [index, review, editing, folded]);

  // The card in the thread takes the keyboard when it appears and nothing is being typed, so 1 and
  // ⏎ answer it. Not on touch screens: focus there would only move the page.
  useEffect(() => {
    if (!autoFocus) return;
    if (!window.matchMedia?.("(pointer: fine)").matches) return;
    if (Object.keys(draft.customText).length || Object.keys(draft.selected).length) return;
    const main = rootRef.current?.closest("main");
    if (main?.parentElement?.querySelector('[aria-label="Jump to latest"]')) return;
    const active = document.activeElement as HTMLElement | null;
    const emptyComposer = active instanceof HTMLTextAreaElement && active.getAttribute("aria-label") === "Message" && !active.value;
    const idle = !active || active === document.body || active === main;
    if (!emptyComposer && !idle && !dock) return;
    (rootRef.current?.querySelector<HTMLButtonElement>("button[data-option]") ?? fieldRef.current)?.focus({ preventScroll: true });
  }, []); // only when it first appears

  function choose(q: InteractiveQuestion, label: string) {
    // A value is changing: the selection tick (report 4.8).
    hapticFor("question-option");
    updateDraft((prev) => {
      const picks = (prev.selected[q.id] ?? []).filter((v) => q.options.some((o) => o.label === v));
      const on = picks.includes(label);
      const next = q.multiSelect ? (on ? picks.filter((v) => v !== label) : [...picks, label]) : on ? [] : [label];
      return { ...prev, selected: { ...prev.selected, [q.id]: next } };
    });
  }

  function setText(q: InteractiveQuestion, text: string) {
    setDictated(null);
    updateDraft((prev) => withOwnAnswer(prev, q, text));
  }

  /**
   * Dictated words for the question that was recording, wherever the card is now: what was typed
   * meanwhile stays, the words go in at the caret if the field shows that question, else after.
   */
  function insertText(questionId: string, words: string) {
    const q = questions.find((x) => x.id === questionId);
    const field = fieldRef.current;
    const clean = words.trim();
    if (!q || !clean) return;
    const shown = Boolean(field?.isConnected && field.dataset.questionId === q.id);
    updateDraft((prev) => {
      const now = prev.customText[q.id] ?? "";
      const at = shown && field && field.selectionStart <= now.length ? field.selectionEnd : now.length;
      const before = now.slice(0, at);
      const after = now.slice(at);
      const glue = (a: string, b: string) => (!a || /\s$/.test(a) || !b || /^[\s.,;:!?]/.test(b) ? "" : " ");
      return withOwnAnswer(prev, q, `${before}${glue(before, clean)}${clean}${glue(clean, after)}${after}`);
    });
    if (!shown || !field) return;
    setDictated(q.id);
    // Edit before sending: the field takes the keyboard with the caret after the new words.
    requestAnimationFrame(() => {
      if (!field.isConnected || field.dataset.questionId !== q.id) return;
      field.focus({ preventScroll: true });
      const end = field.value.length;
      field.setSelectionRange(end, end);
    });
  }

  function fillRecommended() {
    if (!canFill) return;
    updateDraft((prev) => fillBlanks(questions, prev));
    if (batch) navigate("review");
  }

  /** Sends the card. Resolves to why it did not go, or null once the hub took it. */
  async function handleSubmit(target?: SendTarget): Promise<string | null> {
    if (batch && !review) return "Review the answers first.";
    if (!complete) return "Answer the missing questions first.";
    if (disabled || submitLock.current) return "Already sending.";
    submitLock.current = true;
    const { answers, notes } = cardPayload(questions, draft);
    setSubmitting(true);
    setSendingTo(target?.name ?? null);
    setSubmitError(null);
    hapticFor("question-submit");
    try {
      await onSubmit(answers, formatAnswerReply(questions, answers, notes), target?.agent, notes);
      return null;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not send the answers.";
      setSubmitError({ text: message, calm: err instanceof AnswerNotStored });
      return message;
    } finally {
      submitLock.current = false;
      setSubmitting(false);
      setSendingTo(null);
    }
  }

  /** The one button that moves the card on: Next, Review, Next unanswered, or Send. */
  function primary(): { label: string; run: () => void; enabled: boolean; sends: boolean } {
    if (batch && !review) {
      const toReview = editing || index === count - 1;
      return { label: toReview ? "Review" : "Next", run: () => navigate(toReview ? "review" : index + 1), enabled: answered[index]!, sends: false };
    }
    if (batch && !complete) return { label: "Next unanswered", run: () => navigate(firstMissing, true), enabled: true, sends: false };
    const label = submitError ? "Retry send" : batch ? "Send answers" : "Send answer";
    return { label, run: () => void handleSubmit(), enabled: complete, sends: true };
  }
  const action = primary();
  // No Next or Send while a recording is open or its words are on their way.
  if (micBusy) action.enabled = false;

  // Answer in the bar (ADR 0073 F72 A). The bar holds one question of this card at a time.
  const inBar = !dock && threadId && answerInBar ? answerInBar : null;
  const barTicket = useRef<number | null>(null);
  const holding = (q: InteractiveQuestion) =>
    Boolean(inBar?.holder && inBar.holder.messageId === messageId && inBar.holder.questionId === q.id);
  const fromBar = useRef<() => Promise<string | null>>(async () => null);
  fromBar.current = async () => {
    if (!batch) return handleSubmit();
    if (!answered[index]) return "Write an answer first.";
    navigate(editing || index === count - 1 ? "review" : index + 1);
    return null;
  };
  function borrowBar(q: InteractiveQuestion) {
    if (!inBar || !threadId || disabled) return;
    barTicket.current = inBar.borrow({
      threadId, messageId, questionId: q.id, question: q.question, multiSelect: Boolean(q.multiSelect),
      submit: () => fromBar.current(),
      onCancel: () => rootRef.current?.querySelector<HTMLElement>(`[data-own-answer="${CSS.escape(q.id)}"]`)?.focus({ preventScroll: true })
    });
  }
  const releaseBar = inBar?.release;
  const holdsShown = holding(current);
  useEffect(() => {
    const ticket = barTicket.current;
    if (ticket === null || !releaseBar) return;
    return () => {
      barTicket.current = null;
      releaseBar(ticket);
    };
  }, [releaseBar, current.id, review, folded, holdsShown]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing || e.defaultPrevented) return;
    const el = e.target instanceof Element ? e.target : null;
    // Keys in the Send menu (a portal, so they still bubble here) and on its chevron are theirs.
    if (!el || !rootRef.current?.contains(el) || el.closest("[data-send-menu]")) return;
    const inField = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      // The first Esc stops the microphone and keeps what was said; the next one leaves.
      if (micControl.current?.phase === "recording") {
        micControl.current.stop();
        return;
      }
      if (onClose) onClose();
      else if (!focusComposer()) rootRef.current?.focus();
      return;
    }
    if (e.repeat && /^(Enter| |[1-9])$/.test(e.key) && (!inField || e.key === "Enter")) {
      e.preventDefault();
      return;
    }
    if (disabled || folded) return;
    if (e.key === "Enter" && !e.shiftKey) {
      const option = el.closest<HTMLElement>("button[data-option]");
      // An option not yet picked is picked; on a picked one, or in the field, ⏎ moves on.
      if (option && option.getAttribute("aria-pressed") !== "true") return;
      if (el instanceof HTMLInputElement) {
        e.preventDefault();
        rootRef.current?.querySelector<HTMLElement>("button[data-option]:not([hidden])")?.focus();
        return;
      }
      if (option || inField || el === rootRef.current || el.matches("[data-review]")) {
        e.preventDefault();
        if (action.enabled) action.run();
      }
      return;
    }
    if (inField || review) return;
    if (/^[1-9]$/.test(e.key)) {
      const n = Number(e.key);
      if (n > current.options.length + 1) return;
      e.preventDefault();
      if (n > current.options.length) {
        (fieldRef.current ?? rootRef.current?.querySelector<HTMLElement>("[data-own-answer]"))?.focus();
        return;
      }
      choose(current, current.options[n - 1]!.label);
      rootRef.current?.querySelector<HTMLElement>(`button[data-option="${n}"]`)?.focus({ preventScroll: true });
      return;
    }
    // In the thread, any other letter starts a typed reply: it goes to the message box, letter included.
    if (!dock && e.key.length === 1 && e.key !== " " && focusComposer()) {
      e.preventDefault();
      document.execCommand("insertText", false, e.key);
    }
  }

  const picks = (draft.selected[current.id] ?? []).filter((label) => current.options.some((o) => o.label === label));
  const text = draft.customText[current.id] ?? "";
  const asNote = picks.length > 0;
  const needle = filter.trim().toLowerCase();
  const shownOptions = current.options.map((o, i) => ({ o, i, shown: !needle || `${o.label} ${o.reason ?? ""}`.toLowerCase().includes(needle) }));
  const hiddenPicks = shownOptions.filter((x) => !x.shown && picks.includes(x.o.label)).length;
  const targets = action.sends ? (sendTargets ?? []) : [];
  const status = review ? `Review answers. ${answeredCount} of ${count} answered.` : batch ? `Question ${index + 1} of ${count}. ${current.question}` : "";
  const labelId = `${baseId}-q`;

  return (
    <div
      ref={rootRef}
      data-craft={dock ? "reply-flow" : "question-card"}
      data-question-card={dock ? undefined : "true"}
      data-question-flow={variant}
      tabIndex={-1}
      role="group"
      aria-label={count === 1 ? "Decision needed" : `${count} decisions needed`}
      onKeyDown={onKeyDown}
      onClickCapture={(event) => {
        if (!event.detail) return;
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
      className={dock
        ? "flex min-h-0 flex-1 flex-col touch-manipulation focus:outline-none"
        : `mt-3 scroll-mt-3 touch-manipulation rounded-xl focus:outline-none ${folded ? "" : "bg-surface-raised hairline"}`}
    >
      <div className={`flex shrink-0 flex-col ${dock ? "border-b border-hairline px-[16px] pb-[10px] pt-[13px]" : "px-3 pt-1"}`}>
        <div data-question-head="" className="flex min-h-[44px] items-center gap-1 text-meta font-medium sm:pointer-fine:min-h-[32px]">
          {!dock && <HelpCircle className="mr-1 size-4 shrink-0 text-attention" aria-hidden />}
          <span className={`mr-auto min-w-0 truncate ${dock ? "text-ui font-semibold text-fg" : "text-fg-2"}`} title={heading}>
            {folded ? "Decision needed" : heading}
          </span>
          {batch && !folded && !held && (
            <button type="button" data-answer-count aria-pressed={review} aria-label={`${answeredCount} of ${count} answered. Review answers`}
              onClick={() => navigate(review ? index : "review", false)}
              className="flex min-h-[44px] items-center gap-1 rounded-md px-2 tabular-nums text-fg-2 hover:text-fg sm:pointer-fine:min-h-[30px]">
              {answeredCount} of {count} answered
              <ChevronDown className={`size-3.5 ${review ? "rotate-180" : ""}`} aria-hidden />
            </button>
          )}
          {!dock && !held && (
            <button type="button" aria-label={folded ? "Resume decisions" : "Collapse decisions"} aria-expanded={!folded}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-md text-fg-2 hover:text-fg sm:pointer-fine:min-h-[30px] sm:pointer-fine:min-w-[30px]"
              onClick={() => setFolded(!folded)}>
              {folded ? <>Resume <ChevronDown className="size-4" /></> : <ChevronUp className="size-4" />}
            </button>
          )}
          {onClose && (
            <button type="button" aria-label="Close and keep the draft" title="Close and keep the draft (Esc)" aria-keyshortcuts="Escape"
              onClick={onClose} className="btn-icon shrink-0 !h-11 !w-11 sm:pointer-fine:!h-8 sm:pointer-fine:!w-8">
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
        {batch && !folded && !held && (
          <div aria-hidden className="mt-[6px] flex gap-[3px]">
            {questions.map((q, i) => (
              <i key={q.id} className={`h-[3px] flex-1 rounded-full ${!review && i === index ? "bg-fg" : answered[i] ? "bg-accent-fg" : "bg-hairline-strong"}`} />
            ))}
          </div>
        )}
      </div>

      {check === "checking" || check === "failed" ? <HeldNote phase={check} retryRef={retryRef} onRetry={onRetryCheck} /> : (
      <div className={dock ? "flex min-h-0 flex-1 flex-col" : "activity-body"} data-expanded={dock ? undefined : !folded} inert={folded || undefined}>
        <div className={dock ? "flex min-h-0 flex-1 flex-col" : "min-h-0 overflow-hidden"}>
          <span role="status" aria-atomic="true" className="sr-only">{status}</span>
          <div className={dock ? "thin-scroll min-h-0 flex-1 overflow-y-auto px-[18px] py-[16px]" : "px-3 pb-2 pt-2"}>
            {review ? (
              <div tabIndex={-1} data-review role="group" aria-label="Review answers" className="focus:outline-none">
                <h3 className="mb-[10px] text-question font-semibold text-fg">Review answers</h3>
                {canFill && (
                  <button type="button" disabled={disabled} onClick={fillRecommended}
                    className="mb-2 min-h-[44px] rounded-md text-meta font-medium text-accent-fg hover:underline sm:pointer-fine:min-h-[28px]">
                    Fill the rest with the recommendations
                  </button>
                )}
                <div className="space-y-[6px]">
                  {questions.map((q, i) => (
                    <button type="button" key={q.id} data-jump disabled={disabled} onClick={() => navigate(i, true)}
                      className="flex min-h-[44px] w-full flex-col items-start gap-[2px] rounded-md bg-surface-hover/60 px-[11px] py-[9px] text-left hover:bg-surface-hover">
                      <span className="text-meta font-medium text-accent-fg">{i + 1}. {q.question}</span>
                      {answered[i] ? (
                        <span className="w-full whitespace-pre-wrap text-compose text-fg [overflow-wrap:anywhere]">
                          {states[i]!.choices.join(", ")}
                          {states[i]!.note && <span className="mt-[2px] block text-meta text-fg-2">Note · {states[i]!.note}</span>}
                        </span>
                      ) : (
                        <span className="text-compose text-attention">Add an answer</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div role="group" aria-labelledby={labelId} data-question-index={index} data-question-id={current.id}>
                {batch && <p className="mb-[4px] text-meta font-medium tabular-nums text-accent-fg">{index + 1} of {count}</p>}
                <h3 id={labelId} className="text-question font-semibold text-fg [overflow-wrap:anywhere]">{current.question}</h3>
                <p className="mb-[10px] mt-[4px] text-meta text-fg-2">
                  {current.options.length === 0 ? "Type or say your answer." : current.multiSelect ? "Pick any number. Add a note below if it needs one." : "Pick one, or type your own. A note below stays with your pick."}
                </p>
                {current.options.length >= FILTER_FROM && (
                  <div className="mb-[6px]">
                    <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} data-escape-local
                      aria-label={`Filter ${current.options.length} options`} placeholder={`Filter ${current.options.length} options`}
                      className="field !min-h-[36px] w-full text-ui" />
                    {hiddenPicks > 0 && <p className="mt-[4px] text-meta text-fg-2">{hiddenPicks} picked {hiddenPicks === 1 ? "option is" : "options are"} hidden by the filter.</p>}
                  </div>
                )}
                <div className={`space-y-[5px] ${!dock && current.options.length >= FILTER_FROM ? "thin-scroll max-h-[min(46dvh,420px)] overflow-y-auto pr-[2px]" : ""}`}>
                  {shownOptions.map(({ o, i, shown }) => {
                    const on = picks.includes(o.label);
                    return (
                      <button key={o.label} type="button" hidden={!shown} data-option={i + 1} disabled={disabled}
                        aria-pressed={on} aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
                        onClick={() => choose(current, o.label)}
                        className={`flex min-h-[44px] w-full items-start gap-[10px] rounded-md border px-[11px] py-[10px] text-left transition-colors duration-[var(--dur-hover)] motion-reduce:transition-none ${
                          on ? "border-accent-fg bg-accent-tint" : "border-transparent bg-surface-hover/60 hover:bg-surface-hover"
                        }`}>
                        <OptionMark index={i + 1} active={on} multi={Boolean(current.multiSelect)} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-baseline gap-x-2">
                            <span className="min-w-0 text-compose font-medium text-fg [overflow-wrap:anywhere]">{o.label}</span>
                            {o.recommended && <span className="ml-auto text-caption font-medium text-accent-fg">Recommended</span>}
                          </span>
                          {o.reason && <span className="mt-[2px] block text-meta leading-snug text-fg-2 [overflow-wrap:anywhere]">{o.reason}</span>}
                        </span>
                      </button>
                    );
                  })}
                  {needle && shownOptions.every((x) => !x.shown) && <p className="py-2 text-meta text-fg-2">No option matches “{filter.trim()}”.</p>}
                </div>
              </div>
            )}
          </div>

          {submitError && !submitError.calm
            ? <p role="alert" className={`text-meta text-danger-fg ${dock ? "px-[16px]" : "px-3"}`}>{submitError.text}</p>
            : (submitError?.calm || check === "missing") && <p role="status" data-reply-note="missing" className={`text-meta text-fg-2 ${dock ? "px-[16px]" : "px-3"}`}>{NOT_STORED}</p>}
          <div className={`shrink-0 ${dock ? "border-t border-hairline px-[16px] pb-[14px] pt-[12px]" : "px-3 pb-2"}`}>
            {!review && (inBar ? (
              <button type="button" data-own-answer={current.id} disabled={disabled}
                aria-label={ownAnswerName({ text, question: current.question, chosen: !asNote && Boolean(text.trim()), held: holding(current) })}
                onClick={() => borrowBar(current)}
                className={`mb-[10px] flex min-h-[44px] w-full items-center gap-[10px] rounded-lg border px-[12px] py-[8px] text-left ${
                  holding(current) ? "border-accent-fg bg-accent-tint" : "border-hairline bg-surface-canvas"
                }`}>
                <span className={`min-w-0 flex-1 whitespace-pre-wrap text-ui [overflow-wrap:anywhere] ${text.trim() ? "text-fg" : "text-fg-3"}`}>
                  {text.trim() || (asNote ? "Add a note to your pick" : "Write my own answer")}
                </span>
                {holding(current) && <span className="shrink-0 text-caption font-medium text-accent-fg">In the message bar</span>}
              </button>
            ) : (
              <div className="mb-[10px] flex items-center gap-[8px] rounded-lg border border-hairline bg-surface-canvas py-[6px] pl-[12px] pr-[7px] focus-within:border-accent-fg">
                <textarea
                  ref={fieldRef}
                  data-own-answer={current.id}
                  data-question-id={current.id}
                  data-escape-local
                  rows={2}
                  disabled={disabled}
                  value={text}
                  onChange={(e) => setText(current, e.target.value)}
                  aria-label={asNote ? `Note for your pick: ${current.question}` : `Your answer to ${current.question}`}
                  placeholder={asNote ? "Add a note to your pick…" : current.options.length ? "Or say or type your own answer…" : "Say or type your answer…"}
                  className="block max-h-[120px] min-h-[44px] w-full flex-1 resize-none bg-transparent py-[2px] text-compose text-fg [field-sizing:content] placeholder:text-fg-3 focus:outline-none"
                />
                <QuestionMic questionId={current.id} onWords={insertText} onPhaseChange={setMicPhase} onError={setMicError}
                  control={micControl} disabled={disabled} threadId={threadId} place={micPlace} />
              </div>
            ))}
            {micError && !review && <p role="alert" data-mic-error className="-mt-[4px] mb-[8px] text-meta text-danger-fg [overflow-wrap:anywhere]">{micError}</p>}
            <div className="flex min-h-[44px] flex-wrap items-center gap-2 sm:pointer-fine:min-h-[36px]">
              {batch && (review || index > 0 || editing) ? (
                <button type="button" className="btn btn-ghost min-h-[44px] sm:pointer-fine:min-h-[32px]" disabled={disabled}
                  onClick={() => (review ? navigate(index) : editing ? navigate("review") : navigate(index - 1))}>
                  <ChevronLeft className="size-3.5" aria-hidden />
                  {review ? "Back" : editing ? "Review" : "Back"}
                </button>
              ) : batch && canFill ? (
                <button type="button" className="min-h-[44px] rounded-md text-meta font-medium text-accent-fg hover:underline" disabled={disabled} onClick={fillRecommended}>
                  Fill recommended
                </button>
              ) : null}
              <span className="hidden min-w-0 flex-1 truncate text-meta text-fg-3 sm:pointer-fine:inline">
                {micPhase === "recording" ? "Listening · Esc or ■ keeps the words"
                  : micPhase === "transcribing" || micPhase === "starting" ? (micPhase === "starting" ? "Opening the microphone…" : "Transcribing on this hub…")
                  : review ? (complete ? "⏎ sends" : "Some answers are missing")
                  : dictated === current.id ? "Edit before sending"
                  : asNote && text.trim() ? "The note goes with your pick" : current.options.length ? "Number to pick · ⏎ to move on" : ""}
              </span>
              <div className="ml-auto flex items-stretch">
                <button type="button" data-submit disabled={!action.enabled || disabled} onClick={action.run}
                  className={`btn btn-primary min-h-[44px] sm:pointer-fine:min-h-[34px] ${targets.length > 0 ? "rounded-r-none" : ""}`}>
                  {submitting ? (sendingTo ? `Sending to ${sendingTo}…` : "Sending…") : action.label}
                  {action.sends ? <Send className="size-3.5" aria-hidden /> : <ArrowRight className="size-3.5" aria-hidden />}
                </button>
                {targets.length > 0 && (
                  <Popover.Root>
                    <Popover.Trigger asChild>
                      <button type="button" data-send-menu disabled={!action.enabled || disabled}
                        aria-label="Send and continue on another engine" title="Send and continue on another engine" aria-haspopup="menu"
                        onClick={(e) => {
                          // A real menu on the Mac and the iPhone; the page's own in a browser.
                          const opened = showNativeMenuFrom(e.currentTarget, [
                            { label: "Send and continue on", disabled: true },
                            ...targets.map((t) => ({ label: sendTargetLabel(t), run: () => void handleSubmit(t) }))
                          ], { phone: true });
                          if (opened) e.preventDefault();
                        }}
                        className="btn btn-primary min-h-[44px] min-w-[44px] rounded-l-none border-l border-surface-canvas/30 !px-0 sm:pointer-fine:min-h-[34px] sm:pointer-fine:min-w-[30px]">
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
              </div>
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
}

/**
 * In place of the options and Send while an unconfirmed answer is checked: what the card is doing,
 * and once the hub cannot be reached, Retry, which only reads the thread again.
 */
function HeldNote({ phase, retryRef, onRetry }: { phase: "checking" | "failed"; retryRef: RefObject<HTMLButtonElement | null>; onRetry?: () => void }) {
  const note = replyPanelNote({ check: phase, loading: false, loadError: null, arrived: false });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 pb-2 pt-1">
      <p role="status" data-reply-note={phase} className={`min-w-0 flex-1 text-meta text-fg-2 ${note.busy ? "flex items-center gap-[8px]" : ""}`}>
        {note.busy && <Loader2 className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />}
        {note.text}
      </p>
      {note.retry && onRetry && (
        <button ref={retryRef} type="button" data-retry-check onClick={onRetry} className="btn btn-primary ml-auto min-h-[44px] sm:pointer-fine:min-h-[34px]">
          Retry
        </button>
      )}
    </div>
  );
}

/** The pick mark, with its number key on a pointer device and a plain mark on touch. */
function OptionMark({ index, active, multi }: { index: number; active: boolean; multi: boolean }) {
  return (
    <span
      aria-hidden
      className={`mt-[1px] flex h-[18px] w-[18px] shrink-0 items-center justify-center border text-caption font-medium tabular-nums ${
        multi ? "rounded-xs" : "rounded-full"
      } ${active ? "border-accent-fg bg-accent text-white" : "border-hairline-strong text-fg-3"}`}
    >
      {active ? <Check className="h-3 w-3 stroke-[3]" /> : index <= 9 ? <span className="pointer-coarse:hidden">{index}</span> : null}
    </span>
  );
}
