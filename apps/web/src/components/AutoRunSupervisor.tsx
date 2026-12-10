import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowUpRight,
  Bot,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CirclePause,
  CirclePlay,
  LoaderCircle,
  MessageSquareText,
  Minus,
  OctagonX,
  Plus,
  Send,
  Square,
  Trash2,
  Undo2,
  Wrench,
  X
} from "lucide-react";
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import {
  declineFinding,
  discardAutoRun,
  pauseAutoRunAccount,
  requeueFinding,
  revertAutoRun,
  setAutoRunCap,
  setAutoRunKillSwitch,
  startAutoRuns,
  steerAutoRun,
  stopAllAutoRuns,
  stopAutoRun
} from "../api.ts";
import type { AutoRunAccountView, AutoRunLimits, AutoRunState, AutoRunView } from "../types.ts";
import {
  PHASES,
  actionReducer,
  budgetUse,
  cohortDisplay,
  createAttentionTimer,
  diffBudget,
  elapsed,
  pausedUntilText,
  phaseIndex,
  pillSummary,
  prNumber,
  quotaLine,
  queueLine,
  reasonLine,
  receiptLines,
  repairLine,
  runTopic,
  shotCaption,
  shotUrl,
  statusWords,
  steerCopy,
  sweepLine,
  timeline,
  type PillTone
} from "../utils/autoRunSupervisor.ts";
import { CopyFieldButton } from "./CopyFieldButton.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";
import { VerdictButtons } from "./VerdictButtons.tsx";

/**
 * The auto-run supervisor (ADR 0027): a header pill on every screen, and a sheet to
 * watch, steer and control A1, A2 and A3. Bottom sheet on the phone, right sheet wider.
 */

const TONE_DOT: Record<PillTone, string> = {
  building: "bg-[var(--accent)]",
  attention: "bg-[var(--status-warn)]",
  calm: "bg-[var(--status-ok)]",
  stopped: "bg-[var(--status-err)]",
  idle: "bg-[var(--text-subtle)]"
};

const STATUS_DOT = {
  ok: "bg-[var(--status-ok)]",
  warn: "bg-[var(--status-warn)]",
  err: "bg-[var(--status-err)]",
  idle: "bg-[var(--text-subtle)]",
  live: "bg-[var(--accent)]"
} as const;

export function AutoRunPill({ state, onOpen }: { state: AutoRunState | null; onOpen: () => void }) {
  const summary = pillSummary(state);
  if (!summary) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${summary.label}. Open the auto-run supervisor`}
      title={summary.label}
      className="auto-pill hit-44 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
    >
      {summary.tone === "idle" ? (
        <Bot className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden />
      ) : (
        <span className={`dot ${TONE_DOT[summary.tone]} ${summary.breathing ? "auto-breathe" : ""}`} aria-hidden />
      )}
      <span className="hidden whitespace-nowrap sm:inline">{summary.label}</span>
      {summary.short && <span className="tabular-nums sm:hidden">{summary.short}</span>}
    </button>
  );
}

// ---- Actions with pending, failed and retry ----

type Run = (key: string, fn: () => Promise<{ state?: AutoRunState } | void>) => void;

function useActions(onState: (s: AutoRunState) => void) {
  const [actions, dispatch] = useReducer(actionReducer, {});
  const retries = useRef(new Map<string, () => void>());
  const run: Run = (key, fn) => {
    const go = () => {
      dispatch({ type: "start", key });
      fn()
        .then((res) => {
          if (res && res.state) onState(res.state);
          dispatch({ type: "done", key });
          retries.current.delete(key);
        })
        .catch((err: unknown) => {
          dispatch({ type: "fail", key, error: err instanceof Error ? err.message : String(err) });
        });
    };
    retries.current.set(key, go);
    go();
  };
  const retry = (key: string) => retries.current.get(key)?.();
  const clear = (key: string) => dispatch({ type: "clear", key });
  return { actions, run, retry, clear };
}

type Actions = ReturnType<typeof useActions>;

function ActionButton({
  actions,
  k,
  onClick,
  children,
  label,
  variant = "secondary",
  disabled = false,
  title
}: {
  actions: Actions;
  k: string;
  onClick: () => void;
  children: ReactNode;
  label: string;
  variant?: "secondary" | "primary" | "danger" | "ghost";
  disabled?: boolean;
  title?: string;
}) {
  const entry = actions.actions[k];
  const pending = entry?.status === "pending";
  const cls = variant === "primary" ? "btn-primary" : variant === "danger" ? "btn-danger" : variant === "ghost" ? "btn-ghost" : "";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || pending}
      aria-busy={pending}
      aria-label={label}
      title={title ?? label}
      className={`btn btn-sm hit-44 auto-tap ${cls}`}
    >
      {pending ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
      {children}
    </button>
  );
}

function ActionError({ actions, keys }: { actions: Actions; keys: string[] }) {
  const failed = keys.find((k) => actions.actions[k]?.status === "failed");
  if (!failed) return null;
  return (
    <div role="alert" className="mt-2 flex items-start gap-2 rounded-[10px] bg-[color-mix(in_srgb,var(--status-err)_9%,transparent)] px-3 py-2 text-[12.5px] text-[var(--text-secondary)]">
      <span className="min-w-0 flex-1 break-words">{actions.actions[failed]?.error ?? "That did not work."}</span>
      <button type="button" className="shrink-0 font-medium text-[var(--text-primary)] underline-offset-2 hover:underline" onClick={() => actions.retry(failed)}>
        Retry
      </button>
      <button type="button" aria-label="Dismiss" className="shrink-0 text-[var(--text-muted)]" onClick={() => actions.clear(failed)}>
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

// ---- Pieces ----

function SlotBadge({ slot, live = false }: { slot: number; live?: boolean }) {
  return (
    <span
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[12px] font-semibold tabular-nums ${
        live ? "bg-[var(--accent-soft)] text-[var(--accent-fg)]" : "bg-[var(--bg-card)] text-[var(--text-secondary)]"
      }`}
    >
      A{slot}
    </span>
  );
}

function PhaseTrack({ run }: { run: AutoRunView }) {
  const at = phaseIndex(run.phase);
  const current = PHASES[at];
  return (
    <div className="mt-3" aria-label={`Step ${at + 1} of ${PHASES.length}: ${current?.label ?? "Getting ready"}`} role="img">
      <div className="flex gap-1">
        {PHASES.map((p, i) => (
          <span
            key={p.id}
            className={`h-[3px] flex-1 rounded-full ${i < at ? "bg-[var(--accent)]" : i === at ? "bg-[var(--accent)] opacity-70" : "bg-[var(--bg-active)]"}`}
          />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-[var(--text-muted)]">
        <span>{current?.label ?? "Getting ready"}</span>
        <span className="tabular-nums">
          {at + 1} of {PHASES.length}
        </span>
      </div>
    </div>
  );
}

function SteerBox({
  run,
  actions,
  onDone,
  takeActiveMs
}: {
  run: AutoRunView;
  actions: Actions;
  onDone: () => void;
  takeActiveMs?: () => number;
}) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const copy = steerCopy(run);
  const k = `steer:${run.id}`;
  useEffect(() => ref.current?.focus(), []);
  const send = () => {
    const message = text.trim();
    if (!message) return;
    actions.run(k, async () => {
      const res = await steerAutoRun(run.id, message, takeActiveMs?.());
      setText("");
      onDone();
      return res;
    });
  };
  return (
    <div className="mt-3 rounded-[12px] bg-[var(--bg-card)] p-2">
      <label className="sr-only" htmlFor={`steer-${run.id}`}>
        Steer A{run.slot}
      </label>
      <textarea
        id={`steer-${run.id}`}
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            send();
          }
        }}
        rows={2}
        maxLength={4000}
        placeholder={copy.placeholder}
        className="block w-full resize-none bg-transparent px-1.5 py-1 text-[14px] leading-[1.45] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-subtle)]"
      />
      <div className="mt-1 flex items-center justify-between gap-2 px-1">
        <span className="text-[11.5px] leading-snug text-[var(--text-muted)]">{copy.hint}</span>
        <div className="flex items-center gap-1">
          <CopyFieldButton value={text} label={`steer note for A${run.slot}`} compact />
          <ActionButton actions={actions} k={k} onClick={send} label={`Send steer to A${run.slot}`} variant="primary" disabled={!text.trim()}>
          <Send className="h-3.5 w-3.5" aria-hidden />
          Send
        </ActionButton>
        </div>
      </div>
    </div>
  );
}

function FilesTouched({ files }: { files: string[] }) {
  const [open, setOpen] = useState(false);
  if (files.length === 0) return null;
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="hit-44 inline-flex items-center gap-1 rounded-md text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
      >
        {files.length} file{files.length === 1 ? "" : "s"} touched
        <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <ul className="mt-1.5 space-y-0.5 font-mono text-[11.5px] text-[var(--text-secondary)]">
          {files.map((f) => (
            <li key={f} className="truncate" title={f}>
              {f}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** How much of the diff guardrails the run has used (ADR 0028): it warns before the runner holds it. */
function DiffMeter({ run, limits }: { run: AutoRunView; limits?: AutoRunLimits }) {
  const budget = diffBudget(run, limits);
  if (!budget) return null;
  const bar = budget.tone === "over" ? "bg-[var(--status-err)]" : budget.tone === "warn" ? "bg-[var(--status-warn)]" : "bg-[var(--accent)]";
  return (
    <div className="mt-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[11.5px] tabular-nums text-[var(--text-muted)]">
        <span>{budget.tone === "ok" ? "Diff budget" : budget.tone === "warn" ? "Close to the diff limit" : "Over the diff limit"}</span>
        <span className={budget.tone === "ok" ? "" : "font-medium text-[var(--text-secondary)]"}>{budget.label}</span>
      </div>
      <div
        role="meter"
        aria-label="Diff budget"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(budget.ratio * 100)}
        aria-valuetext={budget.label}
        className="mt-1 h-1 overflow-hidden rounded-full bg-[var(--bg-card)]"
      >
        <div className={`h-full rounded-full ${bar} transition-[width] duration-500`} style={{ width: `${Math.max(2, budget.ratio * 100)}%` }} />
      </div>
    </div>
  );
}

/**
 * What the running turn has used against its ceilings (ADR 0032, slice 3). The bar fills toward
 * the ceiling, which is what stops the turn; the tick is the report's target for a fix.
 */
function BudgetMeter({ run }: { run: AutoRunView }) {
  const use = budgetUse(run);
  if (!use) return null;
  const bar = use.tone === "over" ? "bg-[var(--status-err)]" : use.tone === "warn" ? "bg-[var(--status-warn)]" : "bg-[var(--accent)]";
  const name = use.stage === "agent" ? "Turn budget" : use.stage === "repair" ? "Repair budget" : "Wrap-up budget";
  return (
    <div className="mt-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[11.5px] tabular-nums text-[var(--text-muted)]">
        <span>{use.tone === "ok" ? name : use.tone === "warn" ? `${name}: nearing the ceiling` : `${name}: at the ceiling`}</span>
        <span className={use.tone === "ok" ? "" : "font-medium text-[var(--text-secondary)]"}>{use.label}</span>
      </div>
      <div
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(use.ratio * 100)}
        aria-valuetext={use.label}
        className="relative mt-1 h-1 overflow-hidden rounded-full bg-[var(--bg-card)]"
      >
        <div className={`h-full rounded-full ${bar} transition-[width] duration-500`} style={{ width: `${Math.max(2, use.ratio * 100)}%` }} />
        <span aria-hidden className="absolute inset-y-0 w-px bg-[var(--text-muted)] opacity-60" style={{ left: `${use.targetAt * 100}%` }} />
      </div>
      {use.pastTarget && <p className="mt-1 text-[11.5px] text-[var(--text-muted)]">Past the usual size of a fix (the tick). The runner only stops it at the ceiling.</p>}
    </div>
  );
}

/** The run's screenshots (ADR 0028): a strip in the receipt, and a lightbox. */
function ShotStrip({ run }: { run: AutoRunView }) {
  const shots = run.shots ?? [];
  const [index, setIndex] = useState<number | null>(null);
  const thumbs = useRef<(HTMLButtonElement | null)[]>([]);
  const lastIndex = useRef(0);
  if (shots.length === 0) return null;
  const current = index === null ? null : shots[index];
  if (index !== null) lastIndex.current = index;
  const go = (delta: number) => setIndex((i) => (i === null ? i : (i + delta + shots.length) % shots.length));
  return (
    <>
      <ul className="-mx-1 mt-2.5 flex gap-2 overflow-x-auto px-1 pb-1 thin-scroll" aria-label="Screenshots of the change">
        {shots.map((shot, i) => (
          <li key={shot.file} className="shrink-0">
            <button
              ref={(el) => {
                thumbs.current[i] = el;
              }}
              type="button"
              onClick={() => setIndex(i)}
              className="block rounded-[10px] text-left auto-tap"
              aria-label={`Open the screenshot at ${shotCaption(shot)}`}
            >
              <img
                src={shotUrl(run.id, shot.file)}
                alt=""
                loading="lazy"
                decoding="async"
                className="h-[104px] w-auto max-w-[180px] rounded-[10px] bg-[var(--bg-surface)] object-cover object-top shadow-[0_0_0_1px_var(--border-hairline)]"
              />
              <span className="mt-1 block text-[11px] tabular-nums text-[var(--text-muted)]">{shotCaption(shot)}</span>
            </button>
          </li>
        ))}
      </ul>
      <Dialog.Root open={current !== null} onOpenChange={(o) => !o && setIndex(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="anim-overlay fixed inset-0 z-[60] bg-black/85" />
          <Dialog.Content
            aria-describedby={undefined}
            onCloseAutoFocus={(e) => {
              // No Dialog.Trigger here: hand focus back to the thumbnail of the last shot seen.
              e.preventDefault();
              const thumb = thumbs.current[lastIndex.current];
              thumb?.focus();
              thumb?.scrollIntoView({ block: "nearest", inline: "nearest" });
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") go(1);
              if (e.key === "ArrowLeft") go(-1);
            }}
            className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 p-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-[max(12px,env(safe-area-inset-top))] outline-none"
          >
            <div className="flex w-full max-w-5xl items-center justify-between gap-2 text-white">
              <Dialog.Title className="min-w-0 truncate text-[14px] font-medium">
                {current ? shotCaption(current) : ""}
                <span className="ml-2 tabular-nums text-white/60">
                  {(index ?? 0) + 1} of {shots.length}
                </span>
              </Dialog.Title>
              <Dialog.Close asChild>
                <button type="button" className="btn-icon text-white hover:bg-white/10" aria-label="Close the screenshot">
                  <X className="h-[18px] w-[18px]" />
                </button>
              </Dialog.Close>
            </div>
            {current && (
              <img
                src={shotUrl(run.id, current.file)}
                alt={`The change at ${shotCaption(current)}`}
                className="min-h-0 max-w-full flex-1 rounded-[10px] object-contain"
              />
            )}
            {shots.length > 1 && (
              <div className="flex items-center gap-2">
                <button type="button" className="btn btn-sm hit-44 bg-white/10 text-white hover:bg-white/20" onClick={() => go(-1)} aria-label="Previous screenshot">
                  <ChevronLeft className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" className="btn btn-sm hit-44 bg-white/10 text-white hover:bg-white/20" onClick={() => go(1)} aria-label="Next screenshot">
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </button>
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function AgentCard({
  account,
  run,
  state,
  actions,
  onOpenThread,
  now,
  takeActiveMs
}: {
  account: AutoRunAccountView;
  run: AutoRunView | undefined;
  state: AutoRunState;
  actions: Actions;
  onOpenThread: (threadId: string) => void;
  now: Date;
  takeActiveMs?: () => number;
}) {
  const [steering, setSteering] = useState(false);
  const live = run?.status === "running";
  const stopKey = run ? `stop:${run.id}` : "";
  const startKey = `start:${account.slot}`;
  const pauseKey = `pause:${account.slot}`;

  return (
    <section
      aria-label={`A${account.slot}${account.finding ? `, ${account.finding.label}` : ""}`}
      className="rounded-[16px] bg-[var(--bg-surface)] p-3.5 shadow-[0_0_0_1px_var(--border-hairline)]"
    >
      <div className="flex items-center gap-2.5">
        <SlotBadge slot={account.slot} live={live} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold text-[var(--text-primary)]">{account.finding ? `${account.finding.label}: ${account.finding.title}` : `Account ${account.slot}`}</div>
          {account.email && <div className="truncate text-[11.5px] text-[var(--text-muted)]">{account.email}</div>}
        </div>
        <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-muted)]">
          {live && run ? elapsed(run.startedAt, now) : !account.signedIn ? "Not signed in" : account.pausedUntil ? "Paused" : "Idle"}
        </span>
      </div>

      {live && run ? (
        <>
          <div className="mt-3 text-[15px] font-semibold leading-snug text-[var(--text-primary)]">{runTopic(run)}</div>
          <p className="mt-1 flex items-start gap-1.5 text-[13px] leading-snug text-[var(--text-secondary)]" aria-live="polite">
            <span className="dot auto-breathe mt-[6px] bg-[var(--accent)]" aria-hidden />
            <span className="min-w-0">{run.now?.text ?? "Working."}</span>
          </p>
          {repairLine(run) && (
            <p className="mt-2 flex items-start gap-1.5 rounded-[10px] bg-[var(--bg-card)] px-2.5 py-1.5 text-[12.5px] font-medium leading-snug text-[var(--text-secondary)]">
              <Wrench className="mt-[2px] h-3.5 w-3.5 shrink-0 text-[var(--status-warn)]" aria-hidden />
              <span className="min-w-0">{repairLine(run)}</span>
            </p>
          )}
          <PhaseTrack run={run} />
          {run.claim?.promise && (
            <blockquote className="mt-3 border-l-2 border-[var(--accent-soft)] pl-2.5 text-[12.5px] leading-[1.5] text-[var(--text-secondary)]">
              {run.claim.promise}
            </blockquote>
          )}
          <DiffMeter run={run} limits={state.limits} />
          <BudgetMeter run={run} />
          <FilesTouched files={run.filesTouched ?? []} />
          {run.external && (
            <p className="mt-2 text-[12px] text-[var(--text-muted)]">Started from the terminal, so you can watch it here but not stop or steer it.</p>
          )}
          {steering && <SteerBox run={run} actions={actions} onDone={() => setSteering(false)} takeActiveMs={takeActiveMs} />}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {run.threadId && (
              <button type="button" className="btn btn-sm hit-44 auto-tap" onClick={() => onOpenThread(run.threadId!)}>
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden />
                Go inside
              </button>
            )}
            {run.canSteer && !steering && (
              <button type="button" className="btn btn-sm hit-44 auto-tap" onClick={() => setSteering(true)} aria-label={`Steer A${run.slot}`}>
                <Send className="h-3.5 w-3.5" aria-hidden />
                Steer
              </button>
            )}
            {run.live && (
              <ActionButton
                actions={actions}
                k={stopKey}
                variant="danger"
                label={`Stop A${run.slot}`}
                disabled={!run.canStop}
                title={run.canStop ? `Stop A${run.slot}` : "Merging: Stop waits for the merge to finish"}
                onClick={() => actions.run(stopKey, () => stopAutoRun(run.id))}
              >
                <Square className="h-3 w-3 fill-current" aria-hidden />
                {run.canStop ? "Stop" : "Merging"}
              </ActionButton>
            )}
          </div>
          <ActionError actions={actions} keys={[stopKey, `steer:${run.id}`]} />
        </>
      ) : (
        <>
          <p className="mt-2 line-clamp-2 text-[12.5px] leading-[1.5] text-[var(--text-muted)]">
            {!account.signedIn
              ? "Sign this Google account in from the usage popover so it can take findings."
              : account.pausedUntil
                ? `Paused ${pausedUntilText(account.pausedUntil, now)}${account.pauseReason === "quota" ? ", because Google pushed back." : "."}`
                : idleLine(state)}
          </p>
          {account.signedIn && quotaLine(account, now) && (
            <p className={`mt-1 text-[12px] leading-snug ${quotaLine(account, now)!.tone === "warn" ? "font-medium text-[var(--status-warn)]" : "text-[var(--text-muted)]"}`}>{quotaLine(account, now)!.text}</p>
          )}
          {account.signedIn && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {account.pausedUntil ? (
                <ActionButton actions={actions} k={pauseKey} label={`Resume A${account.slot}`} onClick={() => actions.run(pauseKey, () => pauseAutoRunAccount(account.slot, { resume: true }))}>
                  <CirclePlay className="h-3.5 w-3.5" aria-hidden />
                  Resume
                </ActionButton>
              ) : (
                <>
                  <ActionButton
                    actions={actions}
                    k={startKey}
                    label={`Start A${account.slot}`}
                    disabled={state.killSwitch || state.usedToday >= state.cap}
                    title={state.killSwitch ? "The kill switch is on" : state.usedToday >= state.cap ? "Today's cap is used up" : `Start A${account.slot}`}
                    onClick={() => actions.run(startKey, () => startAutoRuns({ accounts: [account.slot] }))}
                  >
                    <CirclePlay className="h-3.5 w-3.5" aria-hidden />
                    Start
                  </ActionButton>
                  <ActionButton actions={actions} k={pauseKey} variant="ghost" label={`Pause A${account.slot} for 24 hours`} onClick={() => actions.run(pauseKey, () => pauseAutoRunAccount(account.slot, { hours: 24 }))}>
                    <CirclePause className="h-3.5 w-3.5" aria-hidden />
                    Pause 24 h
                  </ActionButton>
                </>
              )}
            </div>
          )}
          <ActionError actions={actions} keys={[startKey, pauseKey]} />
        </>
      )}
    </section>
  );
}

function TimelineRow({
  run,
  actions,
  onOpenThread,
  onState,
  takeActiveMs
}: {
  run: AutoRunView;
  actions: Actions;
  onOpenThread: (threadId: string) => void;
  onState: (state: AutoRunState) => void;
  takeActiveMs?: () => number;
}) {
  const [open, setOpen] = useState(false);
  const [steering, setSteering] = useState(false);
  const [confirm, setConfirm] = useState<"revert" | "discard" | null>(null);
  const words = statusWords(run);
  const pr = prNumber(run.prUrl);
  const reason = reasonLine(run);
  const time = new Date(run.finishedAt ?? run.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const revertKey = `revert:${run.id}`;
  const discardKey = `discard:${run.id}`;
  useEffect(() => {
    if (!confirm) return;
    const t = window.setTimeout(() => setConfirm(null), 4000);
    return () => window.clearTimeout(t);
  }, [confirm]);

  return (
    <li className="py-3">
      <div className="flex items-start gap-2.5">
        <span className={`dot mt-[7px] ${STATUS_DOT[words.tone]}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5 text-[12px] text-[var(--text-muted)]">
            <span className="font-semibold text-[var(--text-secondary)]">A{run.slot}</span>
            <span>·</span>
            <span className={words.tone === "warn" ? "font-medium text-[var(--status-warn)]" : words.tone === "err" ? "font-medium text-[var(--status-err)]" : ""}>{words.label}</span>
            <span>·</span>
            <span className="tabular-nums">{time}</span>
            {run.needsYou && <span className="ml-auto rounded-full bg-[var(--accent-soft)] px-1.5 text-[10.5px] font-semibold text-[var(--accent-fg)]">New</span>}
          </div>
          <div className="mt-0.5 text-[14px] font-medium leading-snug text-[var(--text-primary)]">{runTopic(run)}</div>
          {reason && <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-[1.45] text-[var(--text-muted)]">{reason}</p>}

          {open && (
            <div className="mt-2 rounded-[12px] bg-[var(--bg-card)] px-3 py-2.5 text-[12.5px] leading-[1.5] text-[var(--text-secondary)]">
              {receiptLines(run).map((line, i) => (
                <p key={i} className={i === 0 ? "font-medium text-[var(--text-primary)]" : "mt-1"}>
                  {line}
                </p>
              ))}
              {run.mergeCommit && <p className="mt-1.5 break-all font-mono text-[11.5px] text-[var(--text-muted)]">{run.mergeCommit}</p>}
              <ShotStrip run={run} />
              {run.status === "merged" && run.finding && run.revert?.status !== "merged" && (
                <VerdictButtons
                  findingId={run.finding.id}
                  runId={run.id}
                  currentVerdict={run.outcome?.verdict ?? null}
                  via="receipt"
                  exposures={run.outcome?.exposures}
                  ageDays={run.outcome?.ageDays}
                  mature={run.outcome?.mature}
                  takeActiveMs={takeActiveMs}
                  onSaved={(_verdict, _label, next) => {
                    if (next) onState(next);
                  }}
                />
              )}
            </div>
          )}

          {steering && <SteerBox run={run} actions={actions} onDone={() => setSteering(false)} takeActiveMs={takeActiveMs} />}

          <div className="-ml-2.5 mt-1.5 flex flex-wrap items-center gap-1">
            <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="btn btn-sm btn-ghost hit-44 auto-tap">
              Receipt
              {(run.shots?.length ?? 0) > 0 && (
                <span className="inline-flex items-center gap-0.5 text-[var(--text-muted)]" aria-label={`with ${run.shots!.length} screenshots`}>
                  <Camera className="h-3 w-3" aria-hidden />
                  {run.shots!.length}
                </span>
              )}
              <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
            </button>
            {run.prUrl && (
              <a href={run.prUrl} target="_blank" rel="noreferrer" className="btn btn-sm btn-ghost hit-44 auto-tap" aria-label={`Open PR ${pr ?? ""} on GitHub`}>
                PR #{pr}
                <ArrowUpRight className="h-3 w-3" aria-hidden />
              </a>
            )}
            {run.threadId && (
              <button type="button" className="btn btn-sm btn-ghost hit-44 auto-tap" onClick={() => onOpenThread(run.threadId!)}>
                Thread
              </button>
            )}
            {run.canSteer && !steering && (
              <button type="button" className="btn btn-sm hit-44 auto-tap" onClick={() => setSteering(true)} aria-label={`Steer A${run.slot} again`}>
                <Send className="h-3.5 w-3.5" aria-hidden />
                Steer
              </button>
            )}
            {run.canRevert && (
              <ActionButton
                actions={actions}
                k={revertKey}
                variant={confirm === "revert" ? "danger" : "secondary"}
                label={confirm === "revert" ? "Tap again to open a revert PR" : `Revert A${run.slot}'s change`}
                onClick={() => {
                  if (confirm !== "revert") return setConfirm("revert");
                  setConfirm(null);
                  actions.run(revertKey, () => revertAutoRun(run.id, takeActiveMs?.()));
                }}
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden />
                {confirm === "revert" ? "Revert for sure?" : "Revert"}
              </ActionButton>
            )}
            {run.canDiscard && (
              <ActionButton
                actions={actions}
                k={discardKey}
                variant={confirm === "discard" ? "danger" : "ghost"}
                label={confirm === "discard" ? "Tap again to delete the worktree" : `Discard A${run.slot}'s worktree`}
                onClick={() => {
                  if (confirm !== "discard") return setConfirm("discard");
                  setConfirm(null);
                  actions.run(discardKey, () => discardAutoRun(run.id, takeActiveMs?.()));
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                {confirm === "discard" ? "Discard for sure?" : "Discard"}
              </ActionButton>
            )}
          </div>
          <ActionError actions={actions} keys={[revertKey, discardKey, `steer:${run.id}`]} />
        </div>
      </div>
    </li>
  );
}

/** Cohort K14 yield, cost denominators, and merged findings awaiting day-14 verdicts (R12). */
function OutcomeCohortSection({
  state,
  onState,
  takeActiveMs
}: {
  state: AutoRunState;
  onState: (state: AutoRunState) => void;
  takeActiveMs: () => number;
}) {
  const display = cohortDisplay(state.outcomes);
  const shownIds = new Set(state.runs.map((r) => r.id));
  const waiting = (state.outcomes?.awaitingVerdict ?? []).filter((v) => v.mature || !shownIds.has(v.runId));
  if (!display && waiting.length === 0) return null;

  return (
    <section aria-label="Outcomes and day-14 yield" className="mt-6 px-1">
      <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Outcomes & day-14 yield</h3>
      {display && (
        <div className="mt-1.5 rounded-[12px] bg-[var(--bg-surface)] px-3 py-2.5 shadow-[0_0_0_1px_var(--border-hairline)]">
          <p className="text-[13px] font-medium text-[var(--text-primary)]">{display.headline}</p>
          {display.details.map((line, i) => (
            <p key={i} className="mt-0.5 text-[12px] leading-snug text-[var(--text-muted)]">
              {line}
            </p>
          ))}
        </div>
      )}
      {waiting.length > 0 && (
        <ul className="mt-2 space-y-2" aria-label="Merged changes awaiting your verdict">
          {waiting.map((item) => (
            <li key={item.runId} className="rounded-[12px] bg-[var(--bg-surface)] px-3 py-2.5 shadow-[0_0_0_1px_var(--border-hairline)]">
              <div className="text-[13px] font-medium leading-snug text-[var(--text-primary)]">
                <span className="tabular-nums text-[var(--text-muted)]">{item.label}</span> {item.title}
              </div>
              <VerdictButtons
                findingId={item.findingId}
                runId={item.runId}
                currentVerdict={item.verdict}
                via="receipt"
                exposures={item.exposures}
                ageDays={item.ageDays}
                mature={item.mature}
                takeActiveMs={takeActiveMs}
                onSaved={(_verdict, _label, next) => {
                  if (next) onState(next);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The finding queue (ADR 0032, slice 2): what the next start claims, and what waits for
 * Luka. Decline keeps a finding as a tombstone; Queue again overrides one.
 */
function FindingQueue({ state, actions, now }: { state: AutoRunState; actions: Actions; now: Date }) {
  const q = state.findings;
  if (!q) return null;
  const sweep = sweepLine(state, now);
  const keys = [...q.needsYou, ...q.next].flatMap((f) => [`decline:${f.id}`, `requeue:${f.id}`]);
  return (
    <section aria-label="Finding queue" className="mt-6 px-1">
      <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Finding queue</h3>
      <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{queueLine(state)}</p>
      {sweep && <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">{sweep}</p>}
      {q.needsYou.length > 0 && (
        <ul className="mt-2 space-y-1.5" aria-label="Findings that need you">
          {q.needsYou.map((f) => (
            <li key={f.id} className="rounded-[12px] bg-[var(--bg-surface)] px-3 py-2.5 shadow-[0_0_0_1px_var(--border-hairline)]">
              <div className="text-[13px] font-medium leading-snug text-[var(--text-primary)]">
                <span className="tabular-nums text-[var(--text-muted)]">{f.label}</span> {f.title}
              </div>
              {f.outcome && <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-[var(--text-muted)]">{f.outcome}</p>}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <ActionButton actions={actions} k={`requeue:${f.id}`} label={`Queue ${f.label} again`} onClick={() => actions.run(`requeue:${f.id}`, () => requeueFinding(f.id))}>
                  <CirclePlay className="h-3.5 w-3.5" aria-hidden />
                  Queue again
                </ActionButton>
                <ActionButton actions={actions} k={`decline:${f.id}`} variant="ghost" label={`Decline ${f.label}`} onClick={() => actions.run(`decline:${f.id}`, () => declineFinding(f.id))}>
                  <X className="h-3.5 w-3.5" aria-hidden />
                  Decline
                </ActionButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {q.next.length > 0 && (
        <ol className="mt-2 divide-y divide-[var(--border-hairline)]" aria-label="Next in the queue">
          {q.next.map((f) => (
            <li key={f.id} className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1 text-[13px] leading-snug text-[var(--text-secondary)]">
                <span className="tabular-nums text-[var(--text-muted)]">{f.label}</span> {f.title}
                {f.proofKind === "browser" && <span className="ml-1 text-[11.5px] text-[var(--text-muted)]">(browser proof)</span>}
              </span>
              <ActionButton actions={actions} k={`decline:${f.id}`} variant="ghost" label={`Decline ${f.label}`} onClick={() => actions.run(`decline:${f.id}`, () => declineFinding(f.id))}>
                <X className="h-3.5 w-3.5" aria-hidden />
              </ActionButton>
            </li>
          ))}
        </ol>
      )}
      <ActionError actions={actions} keys={keys} />
    </section>
  );
}

/** What an idle account would do on Start: the next finding, or why nothing would start. */
function idleLine(state: AutoRunState): string {
  const next = state.findings?.next[0];
  if (next) return `Start takes the top finding: ${next.label}, ${next.title}`;
  if (!state.findings) return "Start claims a finding from the queue.";
  return "The queue is empty, so Start does nothing. Tap the flag on any screen when something gets in your way.";
}

export function AutoRunSheet({
  open,
  onOpenChange,
  state,
  onState,
  onOpenThread,
  modelLabel
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: AutoRunState | null;
  onState: (state: AutoRunState) => void;
  onOpenThread: (threadId: string) => void;
  modelLabel?: string | null;
}) {
  const actions = useActions(onState);
  const [now, setNow] = useState(() => new Date());
  const [confirmKill, setConfirmKill] = useState(false);
  const attentionRef = useRef<ReturnType<typeof createAttentionTimer> | null>(null);
  if (!attentionRef.current) attentionRef.current = createAttentionTimer();
  const takeActiveMs = () => attentionRef.current?.take() ?? 0;

  useEffect(() => {
    const timer = attentionRef.current;
    if (!timer || !open) return;
    timer.start();
    const touch = () => timer.touch();
    const onVis = () => {
      if (document.visibilityState === "visible") timer.touch();
      else timer.pause();
    };
    document.addEventListener("pointerdown", touch, { passive: true });
    document.addEventListener("keydown", touch);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      timer.pause();
      document.removeEventListener("pointerdown", touch);
      document.removeEventListener("keydown", touch);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [open]);

  // Focus goes back where it was (usually the pill) when the sheet closes.
  const returnFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open) returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const t = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(t);
  }, [open]);
  useEffect(() => {
    if (!confirmKill) return;
    const t = window.setTimeout(() => setConfirmKill(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirmKill]);

  const groups = timeline(state);
  const running = state?.runs.filter((r) => r.status === "running") ?? [];
  const liveCount = running.filter((r) => r.live).length;
  const startable = state ? state.accounts.filter((a) => a.signedIn && !a.pausedUntil && !a.liveRunId).length : 0;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const back = returnFocus.current;
            const target =
              back && back !== document.body && document.contains(back)
                ? back
                : document.querySelector<HTMLElement>("button[aria-label$='Open the auto-run supervisor']");
            target?.focus();
          }}
          className="anim-sheet fixed inset-x-0 bottom-0 z-50 flex h-[88dvh] flex-col overflow-hidden rounded-t-[20px] bg-[var(--bg-elevated)] shadow-[var(--shadow-elevated)] outline-none md:inset-y-0 md:left-auto md:right-0 md:h-auto md:w-[420px] md:rounded-none md:border-l md:border-[var(--border-hairline)] md:pt-[env(safe-area-inset-top)]"
        >
          <SheetGrabber className="md:hidden" />
          <div className="flex items-start justify-between gap-2 px-5 pb-3 pt-2 md:pt-5">
            <div className="min-w-0">
              <Dialog.Title className="text-[17px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">Auto-runs</Dialog.Title>
              {state && (
                <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
                  {modelLabel ? `${modelLabel} · ` : ""}
                  {state.usedToday} of {state.cap} today
                </p>
              )}
            </div>
            <Dialog.Close asChild>
              <button type="button" className="btn-icon -mr-2" aria-label="Close the supervisor">
                <X className="h-[18px] w-[18px]" />
              </button>
            </Dialog.Close>
          </div>

          <div className="safe-pb min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6">
            {!state ? (
              <p className="px-1 py-8 text-center text-[13px] text-[var(--text-muted)]">Connecting to the hub…</p>
            ) : (
              <>
                {state.killSwitch && (
                  <div role="status" className="mb-3 flex items-center gap-3 rounded-[14px] bg-[color-mix(in_srgb,var(--status-err)_10%,transparent)] px-3.5 py-3">
                    <OctagonX className="h-4 w-4 shrink-0 text-[var(--status-err)]" aria-hidden />
                    <span className="min-w-0 flex-1 text-[13px] text-[var(--text-primary)]">The kill switch is on. Nothing starts until you turn it off.</span>
                    <ActionButton actions={actions} k="kill" label="Turn the kill switch off" onClick={() => actions.run("kill", () => setAutoRunKillSwitch(false))}>
                      Turn off
                    </ActionButton>
                  </div>
                )}

                <div className="space-y-2.5">
                  {state.accounts.map((account) => (
                    <AgentCard
                      key={account.slot}
                      account={account}
                      run={state.runs.find((r) => r.id === account.liveRunId) ?? undefined}
                      state={state}
                      actions={actions}
                      onOpenThread={onOpenThread}
                      now={now}
                      takeActiveMs={takeActiveMs}
                    />
                  ))}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 px-1">
                  <ActionButton
                    actions={actions}
                    k="start-all"
                    variant="primary"
                    label="Start every free account"
                    disabled={state.killSwitch || startable === 0 || state.usedToday >= state.cap}
                    title={state.usedToday >= state.cap ? "Today's cap is used up" : "Start every free account"}
                    onClick={() => actions.run("start-all", () => startAutoRuns({}))}
                  >
                    <CirclePlay className="h-3.5 w-3.5" aria-hidden />
                    Start all
                  </ActionButton>
                  {liveCount > 0 && (
                    <ActionButton actions={actions} k="stop-all" variant="danger" label="Stop every running agent" onClick={() => actions.run("stop-all", () => stopAllAutoRuns())}>
                      <Square className="h-3 w-3 fill-current" aria-hidden />
                      Stop all
                    </ActionButton>
                  )}
                  <div className="ml-auto flex items-center gap-1" role="group" aria-label="Today's cap">
                    <span className="mr-1 text-[12.5px] text-[var(--text-muted)]">Cap</span>
                    <button
                      type="button"
                      className="btn-icon btn-icon-sm"
                      aria-label="Lower today's cap"
                      disabled={state.cap <= 0 || actions.actions.cap?.status === "pending"}
                      onClick={() => actions.run("cap", () => setAutoRunCap(state.cap - 1))}
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-6 text-center text-[14px] font-semibold tabular-nums text-[var(--text-primary)]" aria-live="polite">
                      {state.cap}
                    </span>
                    <button
                      type="button"
                      className="btn-icon btn-icon-sm"
                      aria-label="Raise today's cap"
                      disabled={state.cap >= 15 || actions.actions.cap?.status === "pending"}
                      onClick={() => actions.run("cap", () => setAutoRunCap(state.cap + 1))}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="px-1">
                  <ActionError actions={actions} keys={["start-all", "stop-all", "cap", "kill"]} />
                </div>

                <FindingQueue state={state} actions={actions} now={now} />

                <OutcomeCohortSection state={state} onState={onState} takeActiveMs={takeActiveMs} />

                <div className="mt-6">
                  {groups.length === 0 ? (
                    <p className="px-1 text-[13px] text-[var(--text-muted)]">Nothing finished today or yesterday.</p>
                  ) : (
                    groups.map((g) => (
                      <section key={g.day} aria-label={g.label} className="mb-4">
                        <h3 className="px-1 text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">{g.label}</h3>
                        <ul className="mt-1 divide-y divide-[var(--border-hairline)] px-1">
                          {g.runs.map((run) => (
                            <TimelineRow
                              key={run.id}
                              run={run}
                              actions={actions}
                              onOpenThread={onOpenThread}
                              onState={onState}
                              takeActiveMs={takeActiveMs}
                            />
                          ))}
                        </ul>
                      </section>
                    ))
                  )}
                </div>

                {!state.killSwitch && (
                  <div className="mt-4 rounded-[14px] px-1 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (!confirmKill) return setConfirmKill(true);
                        setConfirmKill(false);
                        actions.run("kill", () => setAutoRunKillSwitch(true));
                      }}
                      className={`btn hit-44 auto-tap w-full ${confirmKill ? "btn-danger-solid" : "btn-danger"}`}
                      aria-label={confirmKill ? "Tap again: stop every agent and block new runs" : "Kill switch: stop every agent and block new runs"}
                    >
                      {actions.actions.kill?.status === "pending" ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <OctagonX className="h-4 w-4" aria-hidden />}
                      {confirmKill ? "Tap again to stop everything" : "Kill switch"}
                    </button>
                    <p className="mt-1.5 text-center text-[11.5px] text-[var(--text-muted)]">Stops every agent now and blocks new runs, the schedule included.</p>
                  </div>
                )}
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The bar above the composer in an auto-run thread: where it is, and Stop. */
export function AutoRunThreadBar({ run, onOpenSupervisor, onState }: { run: AutoRunView; onOpenSupervisor: () => void; onState: (s: AutoRunState) => void }) {
  const actions = useActions(onState);
  const words = statusWords(run);
  const live = run.status === "running";
  const stopKey = `stop:${run.id}`;
  return (
    <div className="mx-auto w-full max-w-3xl px-4 sm:px-6">
      <div className="flex items-center gap-2.5 rounded-[14px] bg-[var(--bg-card)] py-1.5 pl-3 pr-1.5">
        <span className={`dot ${live ? "auto-breathe bg-[var(--accent)]" : STATUS_DOT[words.tone]}`} aria-hidden />
        <button type="button" onClick={onOpenSupervisor} className="min-w-0 flex-1 truncate py-1.5 text-left text-[12.5px] text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text-primary)]">A{run.slot}</span>
          {" · "}
          {live ? `${PHASES[phaseIndex(run.phase)]?.label ?? "Getting ready"} · ${elapsed(run.startedAt)}` : words.label}
          {live && run.now?.text ? <span className="hidden sm:inline">{` · ${run.now.text}`}</span> : null}
        </button>
        {run.live && (
          <ActionButton
            actions={actions}
            k={stopKey}
            variant="danger"
            label={`Stop A${run.slot}`}
            disabled={!run.canStop}
            title={run.canStop ? `Stop A${run.slot}` : "Merging: Stop waits for the merge to finish"}
            onClick={() => actions.run(stopKey, () => stopAutoRun(run.id))}
          >
            <Square className="h-3 w-3 fill-current" aria-hidden />
            Stop
          </ActionButton>
        )}
      </div>
      <ActionError actions={actions} keys={[stopKey]} />
    </div>
  );
}
