import * as Popover from "@radix-ui/react-popover";
import { AlertTriangle, Archive, Check, ChevronDown, CircleHelp, FileText, ListTree, Loader2, Scale, X } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import {
  TIDY_AMBITIONS,
  TIDY_MODES,
  TIDY_SPINNER_AFTER_MS,
  tidyChipLayout,
  tidyChipText,
  tidyChipWantsTap,
  tidyDiff,
  tidyDiffCounts,
  tidyFrameChipLabel,
  tidyFrameText,
  NO_TIDY_REFS,
  type TidyChip,
  type TidyFinished,
  type TidyAsked,
  type TidyClash,
  type TidyFrame,
  type TidyQuestion,
  type TidyRefChip,
  type TidyRefChoice,
  type TidyRefs,
  type TidyRowChip,
  type TidyState,
  type TidySupersededChip,
  type TidyStream,
  type TidyStreaming,
  type TidyVersion
} from "../../utils/promptTidy.ts";
import { holdNativeKeyboard } from "../../utils/nativeComposer.ts";
import { tidyKindLabel } from "@luka-ai-hub/core/tidyFrame";

/**
 * The frame row of Tidy up v3 (ADR 0061 decision 5): one row under the box. While the words
 * stream it is one status line with Cancel. Afterwards it holds what code added and what the
 * guard found, as chips Luka can change with one tap: the kind chip (with the exact text that
 * will follow his words), the guard chips (Restore puts his sentence back), a request that
 * clashes with an accepted decision (shown, never sent), up to three optional questions, the files he pointed at ("Which one?", a replaced record, a reference
 * with an x) and, on long input, Restructure; then the Original and Tidied switch (and
 * Grouped), Show changes and Undo. Nothing here blocks Send.
 */
export interface TidyRowProps {
  state: Exclude<TidyState, { phase: "idle" }>;
  /** The words as they stream; only read to know whether any arrived yet. */
  stream: TidyStream | null;
  /** What the box holds now, for the changes view. */
  current: string;
  /** "dock": the row stands alone above the iPhone app's native bar. */
  placement?: "card" | "dock";
  /** False where no frame is sent (steering an autonomous run): no kind chip then. */
  withFrame: boolean;
  /** The agent the send goes to: the frame is shaped for it. */
  agent?: string;
  /** The x on a reference, a replaced record or a "Which one?". */
  onDropRef: (id: string) => void;
  /** His pick for "Which one?", or the newer record for a replaced one. */
  onPickRef: (from: { choice: string } | { superseded: string }, path: string) => void;
  onCancel: () => void;
  onRetry: () => void;
  onDismiss: () => void;
  onToggle: (to: TidyVersion) => void;
  onRestructure: () => void;
  /** His answer to a question chip; null leaves it open. */
  onAnswer: (id: string, answer: number | null) => void;
  /** Every question he has not answered takes its default. */
  onDefaults: () => void;
  onDropQuestion: (id: string) => void;
  /** A clash with a decision: closed, or the record goes along as a reference. */
  onClash: (id: string, as: "dismissed" | "added") => void;
  onUndo: () => void;
  onFrame: (frame: Partial<TidyFrame>) => void;
  /** Puts the chip's sentence back. "place": it has no place to go back to; ask where. */
  onRestore: (chipId: string) => "done" | "place";
  onPlaceAtEnd: (chipId: string) => void;
  /** A chip that only points at the changes was opened. */
  onSeen: (chipId: string) => void;
}

/** A menu above the row: never taller than the room there is, with the keyboard up too. */
const menu = "menu anim-pop thin-scroll max-h-[var(--radix-popover-content-available-height)] overflow-y-auto";
const quiet = "btn btn-ghost btn-sm hit-44 !h-7 shrink-0 !px-2 !text-meta";
/** On a button that only changes the text: in the iPhone app the keyboard stays up for it. */
const KEEPS_TYPING = { "data-keeps-typing": true } as const;
const item = (i: number): CSSProperties => ({ "--list-i": Math.min(i, 4) } as CSSProperties);

export function TidyRow(props: TidyRowProps) {
  const { state, placement = "card" } = props;
  return (
    <div
      className="list-item anim-list-in"
      data-tidy-placement={placement}
      onTouchStart={placement === "dock" ? (e) => (e.target as Element).closest("[data-keeps-typing]") && holdNativeKeyboard() : undefined}
    >
      <div className="list-item-body">
        <div data-craft="tidy-row" data-phase={state.phase} className="tidy-row">
          {state.phase === "streaming" ? (
            <Cleaning state={state} stream={props.stream} onCancel={props.onCancel} onDropRef={props.withFrame ? props.onDropRef : null} />
          ) : state.phase === "failed" ? (
            <div key="failed" className="tidy-settle flex min-w-0 flex-1 items-center gap-2">
              <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0 text-attention" />
              <span className="min-w-0 flex-1 text-meta text-fg-2">{state.message}</span>
              {props.withFrame && <NamedRefs refs={state.refs} onDropRef={props.onDropRef} />}
              <button type="button" {...KEEPS_TYPING} className={quiet} onClick={props.onRetry}>
                Retry
              </button>
              <button type="button" {...KEEPS_TYPING} aria-label="Dismiss" title="Dismiss" className="btn-icon btn-icon-sm !h-7 !w-7 shrink-0" onClick={props.onDismiss}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <Finished {...props} state={state} />
          )}
        </div>
      </div>
    </div>
  );
}

function Cleaning({ state, stream, onCancel, onDropRef }: { state: TidyStreaming; stream: TidyStream | null; onCancel: () => void; onDropRef: ((id: string) => void) | null }) {
  const hasWords = useSyncExternalStore(
    (listener) => stream?.subscribe(listener) ?? (() => undefined),
    () => Boolean(stream?.get().cleaned),
    () => false
  );
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const left = Math.max(0, state.startedAt + TIDY_SPINNER_AFTER_MS - Date.now());
    const id = window.setTimeout(() => setSlow(true), left);
    return () => window.clearTimeout(id);
  }, [state.startedAt]);
  return (
    <div key="cleaning" className="flex min-w-0 flex-1 items-center gap-2">
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-meta text-fg-2">
        {slow && !hasWords && <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 animate-spin text-fg-3" />}
        {state.base ? "Restructuring" : "Cleaning"}
      </span>
      {onDropRef && <NamedRefs refs={state.refs} onDropRef={onDropRef} />}
      <button type="button" {...KEEPS_TYPING} className={quiet} onClick={onCancel} aria-keyshortcuts="Escape" title={state.base ? "Cancel: the tidied text stays as it is (Esc)" : "Cancel: your text comes back exactly (Esc)"}>
        Cancel
        <span aria-hidden className="kbd hidden sm:inline-flex">
          Esc
        </span>
      </button>
    </div>
  );
}

const VERSION_LABELS: Record<TidyVersion, string> = { original: "Original", tidied: "Tidied", grouped: "Grouped" };

function Finished(props: TidyRowProps & { state: TidyFinished }) {
  const { state, current } = props;
  const [changesOpen, setChangesOpen] = useState(false);
  const tidied = state.showing !== "original";
  const { inView, folded } = tidyChipLayout(state);
  const redo = `${state.showing} ${tidyFrameChipLabel(state.frame)} ${state.questions.map((q) => q.answer).join(",")} ${state.restructureFailed ?? ""}`;
  const { lineRef, fits } = useFittingChips(inView, folded.length > 0, redo);
  const shown = inView.filter((c) => fits.has(c.id));
  const rest = [...inView.filter((c) => !fits.has(c.id)), ...folded];
  const versions: TidyVersion[] = state.versions.grouped === undefined ? ["original", "tidied"] : ["original", "tidied", "grouped"];
  const showChanges = (chipId?: string) => {
    setChangesOpen(true);
    if (chipId) props.onSeen(chipId);
  };
  const actions: ChipActions = {
    onRestore: props.onRestore,
    onPlaceAtEnd: props.onPlaceAtEnd,
    onShowChanges: showChanges,
    onDropRef: props.onDropRef,
    onPickRef: props.onPickRef,
    onAnswer: props.onAnswer,
    onDefaults: props.onDefaults,
    onDropQuestion: props.onDropQuestion,
    onClash: props.onClash,
    canAdd: props.withFrame && state.frame.kind !== "none",
    onRestructure: props.onRestructure,
    openQuestions: state.questions.filter((q) => q.answer === null).length
  };
  // Where no frame is sent (a steer), only what concerns the text itself is offered.
  const offered = (c: TidyRowChip) => props.withFrame || c.type === "guard" || c.type === "clash" || c.type === "restructure";

  return (
    <>
      <div ref={lineRef} key="chips" className="tidy-chips tidy-settle" data-tidy-chips>
        {tidied ? (
          <>
            {props.withFrame && <KindChip frame={state.frame} refs={state.refs} asked={state} agent={props.agent} onFrame={props.onFrame} />}
            {shown.filter(offered).map((c, i) => (
              <RowChip key={c.id} item={c} index={i + 1} shrinks={shown.length === 1} {...actions} />
            ))}
            {rest.some(offered) && <FoldedChips chips={rest.filter(offered)} index={shown.length + 1} {...actions} />}
          </>
        ) : (
          <span className="truncate px-1 text-meta text-fg-3">
            {state.editedMeanwhile ? "The box changed while this ran, so your text stays." : "Your own words. No frame is added."}
          </span>
        )}
      </div>
      <div className="tidy-actions tidy-settle">
        <div {...KEEPS_TYPING} className="segmented shrink-0" role="group" aria-label="Which version is in the box">
          {versions.map((version) => (
            <button
              key={version}
              type="button"
              className="hit-44"
              data-active={state.showing === version}
              aria-pressed={state.showing === version}
              onClick={() => state.showing !== version && props.onToggle(version)}
            >
              {VERSION_LABELS[version]}
            </button>
          ))}
        </div>
        <ChangesView
          open={changesOpen}
          onOpenChange={setChangesOpen}
          original={tidied ? state.versions.original : current}
          tidied={tidied ? current : state.versions.tidied}
        />
        <button type="button" {...KEEPS_TYPING} className={quiet} onClick={props.onUndo} title="Undo: the text from before Tidy up, and this row closes">
          Undo
        </button>
      </div>
    </>
  );
}

const CHIP_GAP = 4;
/** Room for "+N". */
const MORE_WIDTH = 36;

/**
 * What stays on the line first: what he acts on, then Restructure, then the references. An
 * answered question ranks as before, so the answer he just picked does not leave the line.
 */
const fitRank = (c: TidyRowChip) => (c.type === "ref" ? 2 : c.type === "restructure" ? 1 : 0);

/**
 * Which chips fit on the line in full. The rest fold into "+N": a chip cut in half says
 * nothing. The first one always shows, with a shorter label if it must: it is the one that
 * matters most. The line keeps their order. Runs before paint, and again when the composer
 * changes width.
 */
function useFittingChips(chips: readonly TidyRowChip[], foldsAlready: boolean, redo: string) {
  const lineRef = useRef<HTMLDivElement | null>(null);
  const widths = useRef(new Map<string, number>());
  const ids = chips.map((c) => c.id).join(" ");
  const order = [...chips].sort((a, b) => fitRank(a) - fitRank(b)).map((c) => c.id).join(" ");
  const [fit, setFit] = useState({ ids, shown: ids });
  // New chips are all laid out once, so their widths are known.
  const shown = fit.ids === ids ? fit.shown : ids;
  useLayoutEffect(() => {
    const line = lineRef.current;
    if (!line) return;
    const measure = () => {
      for (const el of line.querySelectorAll<HTMLElement>("[data-chip-id]:not([data-shrinks])")) widths.current.set(el.dataset.chipId!, el.offsetWidth);
      const list = order ? order.split(" ") : [];
      let used = line.querySelector<HTMLElement>("[data-tidy-kind]")?.offsetWidth ?? 0;
      const taken: string[] = [];
      for (const [i, id] of list.entries()) {
        const next = used + CHIP_GAP + (widths.current.get(id) ?? 0);
        const more = foldsAlready || i < list.length - 1 ? CHIP_GAP + MORE_WIDTH : 0;
        if (next + more > line.clientWidth) break;
        used = next;
        taken.push(id);
      }
      if (!taken.length && list.length) taken.push(list[0]!);
      const value = taken.join(" ");
      setFit((prev) => (prev.ids === ids && prev.shown === value ? prev : { ids, shown: value }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(line);
    return () => observer.disconnect();
  }, [ids, order, foldsAlready, redo]);
  return { lineRef, fits: new Set(shown.split(" ")) };
}

/* ---------- The kind chip and "What gets sent" ---------- */

const KIND_HELP: Record<(typeof TIDY_MODES)[number], string> = {
  execute: "Make the change",
  debug: "Find and fix the cause",
  plan: "Research, ask, plan",
  brainstorm: "Explore, no edits",
  research: "Findings with sources",
  review: "Findings, no edits"
};

function KindChip({ frame, refs, asked, agent, onFrame }: { frame: TidyFrame; refs: TidyRefs; asked: TidyAsked; agent?: string; onFrame: (frame: Partial<TidyFrame>) => void }) {
  const asks = frame.kind === "unknown";
  const text = tidyFrameText(frame, refs, agent, asked);
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-tidy-kind
          data-tone={asks ? "attention" : undefined}
          className="tidy-chip hit-44"
          style={item(0)}
          title={asks ? "Tidy up could not tell what kind of request this is. Pick one, or send without a frame." : "What kind of request this is. Tap to change it or to see what gets sent."}
        >
          {asks && <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{tidyFrameChipLabel(frame)}</span>
          <ChevronDown aria-hidden className="h-3 w-3 shrink-0 opacity-60" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(25rem,calc(100vw-24px))] p-2`} data-tidy-frame-menu>
          <p className="menu-label">Kind</p>
          <div role="radiogroup" aria-label="Kind of request" className="grid grid-cols-2 gap-0.5">
            {TIDY_MODES.map((kind) => (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={frame.kind === kind}
                className="menu-item !min-h-9"
                onClick={() => onFrame({ kind })}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-ui text-fg">{tidyKindLabel(kind)}</span>
                  <span className="block truncate text-caption text-fg-3">{KIND_HELP[kind]}</span>
                </span>
                {frame.kind === kind && <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-2" />}
              </button>
            ))}
            <button type="button" role="radio" aria-checked={frame.kind === "none"} className="menu-item col-span-2 !min-h-9" onClick={() => onFrame({ kind: "none" })}>
              <span className="min-w-0 flex-1 text-ui text-fg">No frame</span>
              {frame.kind === "none" && <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-2" />}
            </button>
          </div>

          <p className="menu-label mt-1">Ambition</p>
          <div className="px-1 pb-1">
            <div className="segmented w-full" role="radiogroup" aria-label="Ambition">
              {TIDY_AMBITIONS.map((ambition) => (
                <button
                  key={ambition}
                  type="button"
                  role="radio"
                  aria-checked={frame.ambition === ambition}
                  data-active={frame.ambition === ambition}
                  className="flex-1 justify-center capitalize"
                  onClick={() => onFrame({ ambition })}
                >
                  {ambition}
                </button>
              ))}
            </div>
          </div>

          <p className="menu-label mt-1">What gets sent</p>
          <div className="px-2.5 pb-2 text-meta leading-normal" data-tidy-frame-text>
            <p className="text-fg-3">Your words, then:</p>
            {text ? (
              <p className="mt-1 whitespace-pre-wrap text-fg-2">{text}</p>
            ) : (
              <p className="mt-1 text-fg-2">{asks ? "Nothing yet. Pick a kind to add its lines." : "Nothing. Only your words are sent."}</p>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ---------- Guard, question and reference chips ---------- */

interface ChipActions {
  onRestore: (chipId: string) => "done" | "place";
  onPlaceAtEnd: (chipId: string) => void;
  onShowChanges: (chipId?: string) => void;
  onDropRef: (id: string) => void;
  onPickRef: (from: { choice: string } | { superseded: string }, path: string) => void;
  onAnswer: (id: string, answer: number | null) => void;
  onDefaults: () => void;
  onDropQuestion: (id: string) => void;
  onClash: (id: string, as: "dismissed" | "added") => void;
  /** A reference can go along: there is a frame to carry it. */
  canAdd: boolean;
  onRestructure: () => void;
  /** Questions he has not answered: "Use defaults" is offered when there are two or more. */
  openQuestions: number;
}

/** What names a reference chip when it is read out or hovered. */
const refName = (ref: TidyRefChip) => (ref.title && ref.title !== ref.label ? `${ref.label}: ${ref.title}` : ref.label);

function RowChip({ item: entry, index, shrinks, ...actions }: { item: TidyRowChip; index: number; shrinks: boolean } & ChipActions) {
  if (entry.type === "guard") return <GuardChip chip={entry.chip} index={index} shrinks={shrinks} {...actions} />;
  if (entry.type === "clash") return <ClashChip clash={entry.clash} index={index} shrinks={shrinks} {...actions} />;
  if (entry.type === "question") return <QuestionChip question={entry.question} index={index} shrinks={shrinks} {...actions} />;
  if (entry.type === "restructure") return <RestructureChip failed={entry.failed} index={index} shrinks={shrinks} onRestructure={actions.onRestructure} />;
  if (entry.type === "choice") return <ChoiceChip id={entry.id} choice={entry.choice} index={index} shrinks={shrinks} {...actions} />;
  if (entry.type === "superseded") return <SupersededChip id={entry.id} replaced={entry.ref} index={index} shrinks={shrinks} {...actions} />;
  return <RefChip id={entry.id} reference={entry.ref} index={index} shrinks={shrinks} onDropRef={actions.onDropRef} />;
}

/** Long input only: groups his points under short headings, on this tap and no other way. */
function RestructureChip({ failed, index, shrinks, onRestructure }: { failed: boolean; index: number; shrinks: boolean; onRestructure: () => void }) {
  return (
    <button
      type="button"
      {...KEEPS_TYPING}
      data-tidy-restructure
      data-chip-id="restructure"
      data-shrinks={shrinks || undefined}
      data-tone={failed ? "attention" : undefined}
      className="tidy-chip hit-44"
      style={item(index)}
      title="Group your points under short headings. Repeats are merged and nothing is added."
      onClick={onRestructure}
    >
      {failed ? <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0" /> : <ListTree aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />}
      <span className="truncate">{failed ? "Restructure failed" : "Restructure"}</span>
      {failed && <span className="shrink-0 font-semibold">Retry</span>}
    </button>
  );
}

/** The answers of one question, in its own menu or under "+N". A tap on one decides it. */
function QuestionOptions({
  question,
  openQuestions,
  onAnswer,
  onDefaults,
  onDrop
}: {
  question: TidyQuestion;
  /** Zero under "+N", which offers "Use defaults" once for all of them. */
  openQuestions: number;
  onAnswer: (answer: number | null) => void;
  onDefaults: () => void;
  onDrop: () => void;
}) {
  return (
    <div role="group" aria-label={question.question} data-tidy-options={question.id}>
      <p className="menu-label !whitespace-normal">{question.question}</p>
      {question.options.map((option, i) => (
        <button key={option} type="button" {...KEEPS_TYPING} data-tidy-answer={i} aria-pressed={question.answer === i} className="menu-item" onClick={() => onAnswer(i)}>
          <span className="min-w-0 flex-1 text-ui text-fg">{option}</span>
          {i === question.defaultIndex && <span className="shrink-0 text-caption text-fg-3">Default</span>}
          <Check aria-hidden className={`h-3.5 w-3.5 shrink-0 text-fg-2 ${question.answer === i ? "" : "invisible"}`} />
        </button>
      ))}
      <div className="menu-sep" />
      {openQuestions > 1 && <UseDefaults count={openQuestions} onDefaults={onDefaults} />}
      {question.answer !== null && (
        <button type="button" {...KEEPS_TYPING} data-tidy-reopen className="menu-item" onClick={() => onAnswer(null)}>
          <span className="min-w-0 flex-1 text-ui text-fg">Leave it for the agent to ask</span>
        </button>
      )}
      <button type="button" {...KEEPS_TYPING} data-tidy-unask className="menu-item" onClick={onDrop}>
        <span className="min-w-0 flex-1 text-ui text-fg">Don't send this question</span>
      </button>
    </div>
  );
}

function UseDefaults({ count, onDefaults }: { count: number; onDefaults: () => void }) {
  return (
    <button type="button" {...KEEPS_TYPING} data-tidy-defaults className="menu-item" onClick={onDefaults}>
      <span className="min-w-0 flex-1 text-ui text-fg">Use defaults for all {count}</span>
    </button>
  );
}

/**
 * One optional question. Untapped it shows what is asked and the model's assumption, and goes
 * to the agent as open; answered it shows his answer. It never blocks anything.
 */
function QuestionChip({ question, index, shrinks, openQuestions, onAnswer, onDefaults, onDropQuestion }: { question: TidyQuestion; index: number; shrinks: boolean } & ChipActions) {
  const [open, setOpen] = useState(false);
  const answered = question.answer !== null;
  const option = question.options[question.answer ?? question.defaultIndex]!;
  const act = (run: () => void) => {
    setOpen(false);
    run();
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-tidy-question={question.id}
          data-answered={answered || undefined}
          data-chip-id={question.id}
          data-shrinks={shrinks || undefined}
          className="tidy-chip hit-44"
          style={item(index)}
          title={answered ? `${question.question} ${option}. Tap to change it.` : `${question.question} Not answered, so the agent will ask you. Tap to pick.`}
          aria-label={answered ? `${question.question} Your answer: ${option}` : `${question.question} Not answered. Assumed: ${option}`}
        >
          {answered ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0" /> : <CircleHelp aria-hidden className="h-3.5 w-3.5 shrink-0" />}
          {/* The question gives way first: the answer it assumes stays readable. */}
          <span className={`min-w-0 truncate ${answered ? "text-fg-3" : ""}`}>{question.question}</span>
          <span className={`max-w-[55%] shrink-0 truncate ${answered ? "font-semibold text-fg" : "text-fg-3"}`}>{option}</span>
          <ChevronDown aria-hidden className="hidden h-3 w-3 shrink-0 opacity-60 sm:block" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(22rem,calc(100vw-24px))]`} data-tidy-question-menu>
          <QuestionOptions
            question={question}
            openQuestions={openQuestions}
            onAnswer={(answer) => act(() => onAnswer(question.id, answer))}
            onDefaults={() => act(onDefaults)}
            onDrop={() => act(() => onDropQuestion(question.id))}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A reference that will be sent: its name, and a tap takes it off. */
function RefChip({ id, reference, index, shrinks, onDropRef }: { id: string; reference: TidyRefChip; index: number; shrinks: boolean; onDropRef: (id: string) => void }) {
  return (
    <button
      type="button"
      {...KEEPS_TYPING}
      data-tidy-ref={reference.path}
      data-chip-id={id}
      data-shrinks={shrinks || undefined}
      className="tidy-chip hit-44"
      style={item(index)}
      title={`${reference.path}. Sent with your words. Tap to leave it out.`}
      aria-label={`Remove reference ${refName(reference)}`}
      onClick={() => onDropRef(reference.path)}
    >
      <FileText aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />
      <span className="truncate">{reference.label}</span>
      <X aria-hidden className="h-3 w-3 shrink-0 opacity-60" />
    </button>
  );
}

/** Code's own hits while the words stream and after a failure: at most two fit next to the status. */
function NamedRefs({ refs, onDropRef }: { refs: TidyRefs | undefined; onDropRef: (id: string) => void }) {
  const named = (refs ?? NO_TIDY_REFS).refs;
  if (!named.length) return null;
  return (
    <span className="tidy-named" data-tidy-named>
      {named.slice(0, 2).map((ref, i) => (
        <RefChip key={ref.path} id={`r:${ref.path}`} reference={ref} index={i} shrinks onDropRef={onDropRef} />
      ))}
    </span>
  );
}

function ChoiceOptions({ choice, onPick, onNone }: { choice: TidyRefChoice; onPick: (path: string) => void; onNone: () => void }) {
  return (
    <>
      <p className="menu-label">Which one did you mean by “{choice.said.length > 40 ? `${choice.said.slice(0, 39)}…` : choice.said}”?</p>
      {choice.options.map((option) => (
        <button key={option.path} type="button" {...KEEPS_TYPING} data-tidy-option={option.path} className="menu-item" onClick={() => onPick(option.path)}>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-ui text-fg">{refName(option)}</span>
            <span className="block truncate text-caption text-fg-3">{option.path}</span>
          </span>
        </button>
      ))}
      <button type="button" {...KEEPS_TYPING} className="menu-item" onClick={onNone}>
        <span className="min-w-0 flex-1 text-ui text-fg">Neither</span>
      </button>
    </>
  );
}

function ChoiceChip({ id, choice, index, shrinks, onPickRef, onDropRef }: { id: string; choice: TidyRefChoice; index: number; shrinks: boolean } & ChipActions) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" data-tidy-choice data-chip-id={id} data-shrinks={shrinks || undefined} data-tone="attention" className="tidy-chip hit-44" style={item(index)} title={`Two or more files answer “${choice.said}”. Tap to pick one.`}>
          <CircleHelp aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Which one?</span>
          <ChevronDown aria-hidden className="h-3 w-3 shrink-0 opacity-60" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(26rem,calc(100vw-24px))]`} data-tidy-choice-menu>
          <ChoiceOptions
            choice={choice}
            onPick={(path) => {
              setOpen(false);
              onPickRef({ choice: choice.id }, path);
            }}
            onNone={() => {
              setOpen(false);
              onDropRef(choice.id);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function SupersededDetail({ replaced, onPick, onDismiss }: { replaced: TidySupersededChip; onPick: (path: string) => void; onDismiss: () => void }) {
  const newer = replaced.by;
  return (
    <div className="p-3">
      <p className="text-meta font-semibold text-fg">{refName(replaced)}</p>
      <p className="mt-1 text-meta text-fg-3">
        {newer ? `Replaced by ${refName(newer)}, so it is not sent.` : "Marked as replaced, so it is not sent."}
      </p>
      <p className="mt-1 truncate text-caption text-fg-3">{replaced.path}</p>
      <div className="mt-2 flex items-center justify-end gap-1.5">
        <button type="button" {...KEEPS_TYPING} className="btn btn-ghost btn-sm hit-44" onClick={onDismiss}>
          Dismiss
        </button>
        {newer && (
          <button type="button" {...KEEPS_TYPING} className="btn btn-sm hit-44" onClick={() => onPick(newer.path)}>
            Add {newer.label}
          </button>
        )}
      </div>
    </div>
  );
}

function SupersededChip({ id, replaced, index, shrinks, onPickRef, onDropRef }: { id: string; replaced: TidySupersededChip; index: number; shrinks: boolean } & ChipActions) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" data-tidy-superseded={replaced.path} data-chip-id={id} data-shrinks={shrinks || undefined} data-tone="attention" className="tidy-chip hit-44" style={item(index)} title={`${refName(replaced)} was replaced, so it is not sent. Tap for what replaced it.`}>
          <Archive aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{replaced.label} superseded</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(22rem,calc(100vw-24px))] p-0`} data-tidy-superseded-menu>
          <SupersededDetail
            replaced={replaced}
            onPick={(path) => {
              setOpen(false);
              onPickRef({ superseded: replaced.path }, path);
            }}
            onDismiss={() => {
              setOpen(false);
              onDropRef(replaced.path);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** What he asks for and what the record says, side by side. Which one holds is his call. */
function ClashDetail({ clash, canAdd, onSettle }: { clash: TidyClash; canAdd: boolean; onSettle: (as: "dismissed" | "added") => void }) {
  return (
    <div className="p-3" data-tidy-clash-detail={clash.id}>
      <p className="text-meta font-semibold text-fg">This may go against {refName(clash.ref)}</p>
      <p className="mt-2 text-caption text-fg-3">You ask</p>
      <p className="select-text text-meta text-fg">{clash.said}</p>
      <p className="mt-1.5 text-caption text-fg-3">Decided</p>
      <p className="select-text text-meta text-fg">{clash.decision}</p>
      <p className="mt-2 text-meta text-fg-3">Only you see this. Your words are sent as they are.</p>
      <div className="mt-2 flex items-center justify-end gap-1.5">
        <button type="button" {...KEEPS_TYPING} data-tidy-clash-dismiss className="btn btn-ghost btn-sm hit-44" onClick={() => onSettle("dismissed")}>
          Dismiss
        </button>
        {canAdd && (
          <button type="button" {...KEEPS_TYPING} data-tidy-clash-add className="btn btn-sm hit-44" title={`Sends ${clash.ref.path} along, so the agent reads it too`} onClick={() => onSettle("added")}>
            Add {clash.ref.label}
          </button>
        )}
      </div>
    </div>
  );
}

function ClashChip({ clash, index, shrinks, canAdd, onClash }: { clash: TidyClash; index: number; shrinks: boolean } & ChipActions) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" data-tidy-clash={clash.ref.path} data-chip-id={clash.id} data-shrinks={shrinks || undefined} data-tone="attention" className="tidy-chip hit-44" style={item(index)} title={`What you ask may go against ${refName(clash.ref)}. Tap to compare them.`}>
          <Scale aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Unclear: {clash.ref.label}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(24rem,calc(100vw-24px))] p-0`} data-tidy-clash-menu>
          <ClashDetail
            clash={clash}
            canAdd={canAdd}
            onSettle={(as) => {
              setOpen(false);
              onClash(clash.id, as);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function restores(chip: TidyChip): chip is TidyChip & { hit: { kind: "literal" | "negation"; sentence: string } } {
  return chip.hit.kind === "literal" || chip.hit.kind === "negation";
}

function GuardChip({ chip, index, shrinks, onRestore, onPlaceAtEnd, onShowChanges }: { chip: TidyChip; index: number; shrinks: boolean } & ChipActions) {
  const [placing, setPlacing] = useState(false);
  const text = tidyChipText(chip.hit);
  const act = () => {
    if (!restores(chip)) return onShowChanges(chip.id);
    if (onRestore(chip.id) === "place") setPlacing(true);
  };
  return (
    <Popover.Root open={placing} onOpenChange={setPlacing}>
      <Popover.Anchor asChild>
        <button type="button" data-tidy-guard={chip.hit.kind} data-chip-id={chip.id} data-shrinks={shrinks || undefined} {...(restores(chip) ? KEEPS_TYPING : null)} data-tone="attention" className="tidy-chip hit-44" style={item(index)} title={text.title} onClick={act}>
          <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{text.label}</span>
          <span className="shrink-0 font-semibold">{text.action}</span>
        </button>
      </Popover.Anchor>
      {restores(chip) && (
        <Popover.Portal>
          <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(22rem,calc(100vw-24px))] p-3`}>
            <p className="text-meta font-semibold text-fg">Where does it go?</p>
            <p className="mt-1 text-meta text-fg-3">The tidied text has no sentence to swap this back into. Your sentence:</p>
            <p className="mt-1.5 select-text whitespace-pre-wrap rounded-md bg-surface-hover px-2 py-1.5 text-meta text-fg">{chip.hit.sentence}</p>
            <div className="mt-2 flex items-center justify-end gap-1.5">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(chip.hit.sentence).catch(() => undefined);
                  setPlacing(false);
                }}
              >
                Copy, I'll place it
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  onPlaceAtEnd(chip.id);
                  setPlacing(false);
                }}
              >
                Add at the end
              </button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}

function FoldedChips({ chips, index, ...actions }: { chips: TidyRowChip[]; index: number } & ChipActions) {
  const [open, setOpen] = useState(false);
  const waiting = chips.filter(tidyChipWantsTap).length;
  // Amber for what the guard found or what adds nothing until he taps; a question is optional.
  const warns = chips.some((c) => (tidyChipWantsTap(c) && c.type !== "question") || (c.type === "restructure" && c.failed));
  const refsOnly = chips.every((c) => c.type === "ref");
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-tidy-more
          data-tone={warns ? "attention" : undefined}
          className="tidy-chip hit-44"
          style={item(index)}
          aria-label={
            waiting
              ? `${chips.length} more ${chips.length === 1 ? "thing" : "things"} to check`
              : refsOnly
                ? `${chips.length} more ${chips.length === 1 ? "reference" : "references"}`
                : `${chips.length} more`
          }
        >
          +{chips.length}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(22rem,calc(100vw-24px))]`}>
          <p className="menu-label">{waiting ? "Also to check" : refsOnly ? "Also sent" : "More"}</p>
          {chips.map((entry) => {
            if (entry.type === "question") {
              return (
                <QuestionOptions
                  key={entry.id}
                  question={entry.question}
                  openQuestions={0}
                  onAnswer={(answer) => actions.onAnswer(entry.question.id, answer)}
                  onDefaults={actions.onDefaults}
                  onDrop={() => actions.onDropQuestion(entry.question.id)}
                />
              );
            }
            if (entry.type === "restructure") {
              return (
                <button
                  key={entry.id}
                  type="button"
                  {...KEEPS_TYPING}
                  data-tidy-restructure
                  className="menu-item"
                  onClick={() => {
                    setOpen(false);
                    actions.onRestructure();
                  }}
                >
                  <ListTree aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />
                  <span className="min-w-0 flex-1 text-ui text-fg">{entry.failed ? "Retry restructure" : "Restructure"}</span>
                </button>
              );
            }
            if (entry.type === "clash") {
              return <ClashDetail key={entry.id} clash={entry.clash} canAdd={actions.canAdd} onSettle={(as) => actions.onClash(entry.clash.id, as)} />;
            }
            if (entry.type === "choice") {
              return <ChoiceOptions key={entry.id} choice={entry.choice} onPick={(path) => actions.onPickRef({ choice: entry.choice.id }, path)} onNone={() => actions.onDropRef(entry.choice.id)} />;
            }
            if (entry.type === "superseded") {
              return <SupersededDetail key={entry.id} replaced={entry.ref} onPick={(path) => actions.onPickRef({ superseded: entry.ref.path }, path)} onDismiss={() => actions.onDropRef(entry.ref.path)} />;
            }
            if (entry.type === "ref") {
              return (
                <button key={entry.id} type="button" {...KEEPS_TYPING} data-tidy-ref={entry.ref.path} className="menu-item" title={entry.ref.path} aria-label={`Remove reference ${refName(entry.ref)}`} onClick={() => actions.onDropRef(entry.ref.path)}>
                  <FileText aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />
                  <span className="min-w-0 flex-1 truncate text-ui text-fg">{refName(entry.ref)}</span>
                  <X aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" />
                </button>
              );
            }
            const { chip } = entry;
            const text = tidyChipText(chip.hit);
            return (
              <button
                key={chip.id}
                type="button"
                className="menu-item"
                title={text.title}
                onClick={() => {
                  if (!restores(chip)) actions.onShowChanges(chip.id);
                  else if (actions.onRestore(chip.id) === "place") actions.onPlaceAtEnd(chip.id);
                  setOpen(false);
                }}
              >
                <AlertTriangle aria-hidden className="h-3.5 w-3.5 shrink-0 text-attention" />
                <span className="min-w-0 flex-1 truncate text-ui text-fg">{text.label}</span>
                <span className="shrink-0 text-meta font-medium text-fg-2">{text.action}</span>
              </button>
            );
          })}
          {actions.openQuestions > 1 && chips.some((c) => c.type === "question") && (
            <UseDefaults
              count={actions.openQuestions}
              onDefaults={() => {
                setOpen(false);
                actions.onDefaults();
              }}
            />
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ---------- Show changes ---------- */

function ChangesView({ open, onOpenChange, original, tidied }: { open: boolean; onOpenChange: (open: boolean) => void; original: string; tidied: string }) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button type="button" data-tidy-changes aria-label="Show changes" className={`${quiet} data-[state=open]:bg-surface-hover`} title="What Tidy up changed, with the removed words struck through">
          Changes
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="end" sideOffset={8} collisionPadding={12} className={`${menu} w-[min(34rem,calc(100vw-24px))] p-0`} data-tidy-changes-view>
          {open && <Changes original={original} tidied={tidied} />}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Changes({ original, tidied }: { original: string; tidied: string }) {
  const parts = useMemo(() => tidyDiff(original, tidied), [original, tidied]);
  const { removed, added } = tidyDiffCounts(parts);
  const count = (n: number, word: string) => `${n} ${n === 1 ? "word" : "words"} ${word}`;
  return (
    <>
      <div className="flex items-baseline justify-between gap-3 px-3.5 pb-1.5 pt-3">
        <span className="text-meta font-semibold text-fg">Changes</span>
        <span className="text-caption text-fg-3">
          {removed === 0 && added === 0 ? "No words changed" : [removed ? count(removed, "removed") : "", added ? count(added, "added") : ""].filter(Boolean).join(" · ")}
        </span>
      </div>
      {/* Read only: the box itself stays a plain text field. */}
      <div className="tidy-changes thin-scroll" tabIndex={0} role="document" aria-label="Changes from your text to the tidied one">
        {parts.map((part, i) => (
          <Fragment key={i}>
            {/* The space between two parts belongs to neither: the line must not run through it. */}
            {i > 0 && !/\s$/.test(parts[i - 1].text) && !/^\s/.test(part.text) ? " " : null}
            {part.type === "removed" ? <del>{part.text}</del> : part.type === "added" ? <ins>{part.text}</ins> : part.text}
          </Fragment>
        ))}
      </div>
    </>
  );
}
