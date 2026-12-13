import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowUpRight,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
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
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { discardAutoRun, revertAutoRun, setAutoRunCap, setAutoRunKillSwitch, steerAutoRun, stopAllAutoRuns, stopAutoRun } from "../api.ts";
import type { AutoRunAccountView, AutoRunLimits, AutoRunState, AutoRunView } from "../types.ts";
import {
  laneLabel,
  PHASES,
  budgetUse,
  cohortDisplay,
  createAttentionTimer,
  diffBudget,
  elapsed,
  phaseIndex,
  prNumber,
  failoverLine,
  reasonLine,
  restartLine,
  receiptLines,
  repairLine,
  runTopic,
  shotCaption,
  shotUrl,
  statusWords,
  steerCopy,
  timeline
} from "../utils/autoRunSupervisor.ts";
import { ActionButton, ActionError, STATUS_DOT, useActions, type Actions } from "./AutoRunControls.tsx";
import { QueueSection, SeatsSection, SlotBadge } from "./AutoRunQueue.tsx";
import { StartPanel, useStart } from "./AutoRunStart.tsx";
import { FrictionDialog } from "./FrictionButton.tsx";
import { CopyFieldButton } from "./CopyFieldButton.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";
import { VerdictButtons } from "./VerdictButtons.tsx";

/**
 * The auto-run supervisor sheet (ADR 0027): watch, steer and control every lane: A1, A3 and Claude.
 * Bottom sheet on the phone, right sheet wider. App.tsx loads it lazily; the header
 * pill and the thread bar live in AutoRunControls.tsx so they stay in the main chunk.
 * Queue-first since ADR 0057: the start checklist, the live runs, the queue, then the seats
 * (AutoRunStart.tsx, AutoRunQueue.tsx).
 */

// ---- Pieces ----

function PhaseTrack({ run }: { run: AutoRunView }) {
  const at = phaseIndex(run.phase);
  const current = PHASES[at];
  return (
    <div className="mt-3" aria-label={`Step ${at + 1} of ${PHASES.length}: ${current?.label ?? "Getting ready"}`} role="img">
      <div className="flex gap-1">
        {PHASES.map((p, i) => (
          <span
            key={p.id}
            className={`h-[3px] flex-1 rounded-full ${i < at ? "bg-accent" : i === at ? "bg-accent opacity-70" : "bg-surface-selected"}`}
          />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-caption text-fg-3">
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
    <div className="mt-3 rounded-lg bg-surface-raised p-2">
      <label className="sr-only" htmlFor={`steer-${run.id}`}>
        Steer {laneLabel(run.slot)}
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
        className="block w-full resize-none bg-transparent px-1.5 py-1 text-ui leading-[1.45] text-fg outline-none placeholder:text-fg-3"
      />
      <div className="mt-1 flex items-center justify-between gap-2 px-1">
        <span className="text-caption leading-snug text-fg-3">{copy.hint}</span>
        <div className="flex items-center gap-1">
          <CopyFieldButton value={text} label={`steer note for ${laneLabel(run.slot)}`} compact />
          <ActionButton actions={actions} k={k} onClick={send} label={`Send steer to ${laneLabel(run.slot)}`} variant="primary" disabled={!text.trim()}>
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
        className="hit-44 inline-flex items-center gap-1 rounded-sm text-meta text-fg-3 hover:text-fg"
      >
        {files.length} file{files.length === 1 ? "" : "s"} touched
        <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <ul className="mt-1.5 space-y-0.5 font-mono text-caption text-fg-2">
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
  const bar = budget.tone === "over" ? "bg-danger" : budget.tone === "warn" ? "bg-attention" : "bg-accent";
  return (
    <div className="mt-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-caption tabular-nums text-fg-3">
        <span>{budget.tone === "ok" ? "Diff budget" : budget.tone === "warn" ? "Close to the diff limit" : "Over the diff limit"}</span>
        <span className={budget.tone === "ok" ? "" : "font-medium text-fg-2"}>{budget.label}</span>
      </div>
      <div
        role="meter"
        aria-label="Diff budget"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(budget.ratio * 100)}
        aria-valuetext={budget.label}
        className="mt-1 h-1 overflow-hidden rounded-full bg-surface-raised"
      >
        <div className={`h-full rounded-full ${bar} transition-[width] duration-[var(--dur-meter)] ease-[var(--ease-out)]`} style={{ width: `${Math.max(2, budget.ratio * 100)}%` }} />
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
  const bar = use.tone === "over" ? "bg-danger" : use.tone === "warn" ? "bg-attention" : "bg-accent";
  const name = use.stage === "agent" ? "Turn budget" : use.stage === "repair" ? "Repair budget" : "Wrap-up budget";
  return (
    <div className="mt-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-caption tabular-nums text-fg-3">
        <span>{use.tone === "ok" ? name : use.tone === "warn" ? `${name}: nearing the ceiling` : `${name}: at the ceiling`}</span>
        <span className={use.tone === "ok" ? "" : "font-medium text-fg-2"}>{use.label}</span>
      </div>
      <div
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(use.ratio * 100)}
        aria-valuetext={use.label}
        className="relative mt-1 h-1 overflow-hidden rounded-full bg-surface-raised"
      >
        <div className={`h-full rounded-full ${bar} transition-[width] duration-[var(--dur-meter)] ease-[var(--ease-out)]`} style={{ width: `${Math.max(2, use.ratio * 100)}%` }} />
        <span aria-hidden className="absolute inset-y-0 w-px bg-fg-3 opacity-60" style={{ left: `${use.targetAt * 100}%` }} />
      </div>
      {use.pastTarget && <p className="mt-1 text-caption text-fg-3">Past the usual size of a fix (the tick). The runner only stops it at the ceiling.</p>}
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
              className="block rounded-md text-left auto-tap"
              aria-label={`Open the screenshot at ${shotCaption(shot)}`}
            >
              <img
                src={shotUrl(run.id, shot.file)}
                alt=""
                loading="lazy"
                decoding="async"
                className="h-[104px] w-auto max-w-[180px] rounded-md bg-surface-raised object-cover object-top shadow-[0_0_0_1px_var(--color-hairline)]"
              />
              <span className="mt-1 block text-caption tabular-nums text-fg-3">{shotCaption(shot)}</span>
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
              <Dialog.Title className="min-w-0 truncate text-ui font-medium">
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
                className="min-h-0 max-w-full flex-1 rounded-md object-contain"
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

/** A working seat: what its run is doing now, with Go inside, Steer and Stop. */
function LiveRunCard({
  account,
  run,
  state,
  actions,
  onOpenThread,
  now,
  takeActiveMs
}: {
  account: AutoRunAccountView;
  run: AutoRunView;
  state: AutoRunState;
  actions: Actions;
  onOpenThread: (threadId: string) => void;
  now: Date;
  takeActiveMs?: () => number;
}) {
  const [steering, setSteering] = useState(false);
  const stopKey = `stop:${run.id}`;

  return (
    <section
      aria-label={`${laneLabel(account.slot)}${account.finding ? `, ${account.finding.label}` : ""}`}
      className="rounded-xl bg-surface-raised p-3.5 shadow-[0_0_0_1px_var(--color-hairline)]"
    >
      <div className="flex items-center gap-2.5">
        <SlotBadge slot={account.slot} live />
        <div className="min-w-0 flex-1">
          <div className="truncate text-ui font-semibold text-fg">{account.finding ? `${account.finding.label}: ${account.finding.title}` : laneLabel(account.slot)}</div>
          {account.email && <div className="truncate text-caption text-fg-3">{account.email}</div>}
        </div>
        <span className="shrink-0 text-meta tabular-nums text-fg-3">{elapsed(run.startedAt, now)}</span>
      </div>

      <div className="mt-3 text-title font-semibold leading-snug text-fg">{runTopic(run)}</div>
      <p className="mt-1 flex items-start gap-1.5 text-ui leading-snug text-fg-2" aria-live="polite">
        <span className="dot auto-breathe mt-[6px] bg-accent" aria-hidden />
        <span className="min-w-0">{run.now?.text ?? "Working."}</span>
      </p>
      {repairLine(run) && (
        <p className="mt-2 flex items-start gap-1.5 rounded-md bg-surface-raised px-2.5 py-1.5 text-meta font-medium leading-snug text-fg-2">
          <Wrench className="mt-[2px] h-3.5 w-3.5 shrink-0 text-attention" aria-hidden />
          <span className="min-w-0">{repairLine(run)}</span>
        </p>
      )}
      {failoverLine(run) && (
        <p className="mt-2 text-meta leading-snug text-fg-3" data-failover>
          {failoverLine(run)}
        </p>
      )}
      <PhaseTrack run={run} />
      {run.claim?.promise && (
        <blockquote className="mt-3 border-l-2 border-accent-tint pl-2.5 text-meta leading-[1.5] text-fg-2">
          {run.claim.promise}
        </blockquote>
      )}
      <DiffMeter run={run} limits={state.limits} />
      <BudgetMeter run={run} />
      <FilesTouched files={run.filesTouched ?? []} />
      {run.external && (
        <p className="mt-2 text-meta text-fg-3">Started from the terminal, so you can watch it here but not stop or steer it.</p>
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
          <button type="button" className="btn btn-sm hit-44 auto-tap" onClick={() => setSteering(true)} aria-label={`Steer ${laneLabel(run.slot)}`}>
            <Send className="h-3.5 w-3.5" aria-hidden />
            Steer
          </button>
        )}
        {run.live && (
          <ActionButton
            actions={actions}
            k={stopKey}
            variant="danger"
            label={`Stop ${laneLabel(run.slot)}`}
            disabled={!run.canStop}
            title={run.canStop ? `Stop ${laneLabel(run.slot)}` : "Merging: Stop waits for the merge to finish"}
            onClick={() => actions.run(stopKey, () => stopAutoRun(run.id))}
          >
            <Square className="h-3 w-3 fill-current" aria-hidden />
            {run.canStop ? "Stop" : "Merging"}
          </ActionButton>
        )}
      </div>
      <ActionError actions={actions} keys={[stopKey, `steer:${run.id}`]} />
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
  const moved = failoverLine(run);
  const restart = restartLine(run);
  const time = new Date(run.finishedAt ?? run.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const revertKey = `revert:${run.id}`;
  const discardKey = `discard:${run.id}`;
  useEffect(() => {
    if (!confirm) return;
    const t = window.setTimeout(() => setConfirm(null), 4000);
    return () => window.clearTimeout(t);
  }, [confirm]);

  return (
    <li className="py-3" data-run={run.id}>
      <div className="flex items-start gap-2.5">
        <span className={`dot mt-[7px] ${STATUS_DOT[words.tone]}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5 text-meta text-fg-3">
            <span className="font-semibold text-fg-2">{laneLabel(run.slot)}</span>
            <span>·</span>
            <span className={words.tone === "warn" ? "font-medium text-attention" : words.tone === "err" ? "font-medium text-danger-fg" : ""}>{words.label}</span>
            <span>·</span>
            <span className="tabular-nums">{time}</span>
            {run.needsYou && <span className="ml-auto rounded-full bg-accent-tint px-1.5 text-caption font-semibold text-accent-fg">New</span>}
          </div>
          <div className="mt-0.5 text-ui font-medium leading-snug text-fg">{runTopic(run)}</div>
          {reason && <p className="mt-0.5 line-clamp-2 text-meta leading-[1.45] text-fg-3">{reason}</p>}
          {moved && (
            <p className="mt-0.5 text-meta leading-[1.45] text-fg-3" data-failover>
              {moved}
            </p>
          )}
          {restart && (
            <p className={`mt-0.5 text-meta leading-[1.45] ${restart.tone === "warn" ? "font-medium text-attention" : "text-fg-3"}`} data-restart={run.restart?.state}>
              {restart.text}
            </p>
          )}

          {open && (
            <div className="mt-2 rounded-lg bg-surface-raised px-3 py-2.5 text-meta leading-[1.5] text-fg-2">
              {receiptLines(run).map((line, i) => (
                <p key={i} className={i === 0 ? "font-medium text-fg" : "mt-1"}>
                  {line}
                </p>
              ))}
              {run.mergeCommit && <p className="mt-1.5 break-all font-mono text-caption text-fg-3">{run.mergeCommit}</p>}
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
                <span className="inline-flex items-center gap-0.5 text-fg-3" aria-label={`with ${run.shots!.length} screenshots`}>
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
              <button type="button" className="btn btn-sm hit-44 auto-tap" onClick={() => setSteering(true)} aria-label={`Steer ${laneLabel(run.slot)} again`}>
                <Send className="h-3.5 w-3.5" aria-hidden />
                Steer
              </button>
            )}
            {run.canRevert && (
              <ActionButton
                actions={actions}
                k={revertKey}
                variant={confirm === "revert" ? "danger" : "secondary"}
                label={confirm === "revert" ? "Tap again to open a revert PR" : `Revert ${laneLabel(run.slot)}'s change`}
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
                label={confirm === "discard" ? "Tap again to delete the worktree" : `Discard ${laneLabel(run.slot)}'s worktree`}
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
      <h3 className="text-meta font-semibold uppercase tracking-[0.04em] text-fg-3">Outcomes & day-14 yield</h3>
      {display && (
        <div className="mt-1.5 rounded-lg bg-surface-raised px-3 py-2.5 shadow-[0_0_0_1px_var(--color-hairline)]">
          <p className="text-ui font-medium text-fg">{display.headline}</p>
          {display.details.map((line, i) => (
            <p key={i} className="mt-0.5 text-meta leading-snug text-fg-3">
              {line}
            </p>
          ))}
        </div>
      )}
      {waiting.length > 0 && (
        <ul className="mt-2 space-y-2" aria-label="Merged changes awaiting your verdict">
          {waiting.map((item) => (
            <li key={item.runId} className="rounded-lg bg-surface-raised px-3 py-2.5 shadow-[0_0_0_1px_var(--color-hairline)]">
              <div className="text-ui font-medium leading-snug text-fg">
                <span className="tabular-nums text-fg-3">{item.label}</span> {item.title}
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

export function AutoRunSheet({
  open,
  onOpenChange,
  state,
  onState,
  onOpenThread,
  modelLabel,
  onOpenUsage
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: AutoRunState | null;
  onState: (state: AutoRunState) => void;
  onOpenThread: (threadId: string) => void;
  modelLabel?: string | null;
  /** Opens the usage popover, where a Google account is signed in. */
  onOpenUsage?: () => void;
}) {
  const actions = useActions(onState);
  const start = useStart(state, onState);
  const [addingFinding, setAddingFinding] = useState(false);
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
  // "Open Usage": the sheet hands focus to the usage pill as it closes. Focus sent back to
  // the sheet's own opener would count as leaving the Usage popover and close it again.
  const openUsage = onOpenUsage
    ? () => {
        returnFocus.current = document.querySelector<HTMLElement>("[data-usage-pill]");
        onOpenUsage();
      }
    : undefined;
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
  const working = state ? state.accounts.flatMap((account) => {
    const run = state.runs.find((r) => r.id === account.liveRunId);
    return run ? [{ account, run }] : [];
  }) : [];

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
          className="anim-sheet fixed inset-x-0 bottom-0 z-50 flex h-[88dvh] flex-col overflow-hidden rounded-t-2xl bg-surface-overlay shadow-[var(--shadow-elevated)] outline-none md:inset-y-0 md:left-auto md:right-0 md:h-auto md:w-[420px] md:rounded-none md:border-l md:border-hairline md:pt-[env(safe-area-inset-top)]"
        >
          <SheetGrabber className="md:hidden" />
          <div className="flex items-start justify-between gap-2 px-5 pb-3 pt-2 md:pt-5">
            <div className="min-w-0">
              <Dialog.Title className="text-title font-semibold tracking-[-0.01em] text-fg">Auto-runs</Dialog.Title>
              {state && (
                <p className="mt-0.5 text-meta text-fg-3">
                  {modelLabel ? `${modelLabel} · ` : ""}
                  {state.usedToday} of {state.cap} today
                  {state.dryRunOnly ? " · dry runs only" : ""}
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
              <p className="px-1 py-8 text-center text-ui text-fg-3">Connecting to the hub…</p>
            ) : (
              <>
                {state.killSwitch && (
                  <div role="status" className="mb-3 flex items-center gap-3 rounded-lg bg-[color-mix(in_srgb,var(--color-danger)_10%,transparent)] px-3.5 py-3">
                    <OctagonX className="h-4 w-4 shrink-0 text-danger-fg" aria-hidden />
                    <span className="min-w-0 flex-1 text-ui text-fg">The kill switch is on. Nothing starts until you turn it off.</span>
                    <ActionButton actions={actions} k="kill" label="Turn the kill switch off" onClick={() => actions.run("kill", () => setAutoRunKillSwitch(false))}>
                      Turn off
                    </ActionButton>
                  </div>
                )}

                <StartPanel state={state} start={start} actions={actions} now={now} onAddFinding={() => setAddingFinding(true)} onOpenUsage={openUsage} />

                {working.length > 0 && (
                  <div className="mb-5 space-y-2.5">
                    {working.map(({ account, run }) => (
                      <LiveRunCard key={account.slot} account={account} run={run} state={state} actions={actions} onOpenThread={onOpenThread} now={now} takeActiveMs={takeActiveMs} />
                    ))}
                  </div>
                )}

                <QueueSection state={state} actions={actions} start={start} now={now} />

                <SeatsSection state={state} actions={actions} now={now} />

                <div className="mt-4 flex flex-wrap items-center gap-2 px-1">
                  <button
                    type="button"
                    className="btn btn-sm hit-44 auto-tap"
                    disabled={state.killSwitch || start.busy}
                    title={state.killSwitch ? "The kill switch is on" : start.busy ? "A start is being checked" : "Start one run on every free seat"}
                    aria-label="Start all: one run on every free seat"
                    onClick={() => start.begin({})}
                  >
                    <CirclePlay className="h-3.5 w-3.5" aria-hidden />
                    Start all
                  </button>
                  {liveCount > 0 && (
                    <ActionButton actions={actions} k="stop-all" variant="danger" label="Stop every running agent" onClick={() => actions.run("stop-all", () => stopAllAutoRuns())}>
                      <Square className="h-3 w-3 fill-current" aria-hidden />
                      Stop all
                    </ActionButton>
                  )}
                  <div className="ml-auto flex items-center gap-1" role="group" aria-label="Today's cap">
                    <span className="mr-1 text-meta text-fg-3">Cap</span>
                    <button
                      type="button"
                      className="btn-icon btn-icon-sm"
                      aria-label="Lower today's cap"
                      disabled={state.cap <= 0 || actions.actions.cap?.status === "pending"}
                      onClick={() => actions.run("cap", () => setAutoRunCap(state.cap - 1))}
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-6 text-center text-ui font-semibold tabular-nums text-fg" aria-live="polite">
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
                  <ActionError actions={actions} keys={["stop-all", "cap", "kill"]} />
                </div>

                <OutcomeCohortSection state={state} onState={onState} takeActiveMs={takeActiveMs} />

                <div className="mt-6">
                  {groups.length === 0 ? (
                    <p className="px-1 text-ui text-fg-3">Nothing finished today or yesterday.</p>
                  ) : (
                    groups.map((g) => (
                      <section key={g.day} aria-label={g.label} className="mb-4">
                        <h3 className="px-1 text-meta font-semibold uppercase tracking-[0.04em] text-fg-3">{g.label}</h3>
                        <ul className="mt-1 divide-y divide-hairline px-1">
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
                  <div className="mt-4 rounded-lg px-1 pt-2">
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
                    <p className="mt-1.5 text-center text-caption text-fg-3">Stops every agent now and blocks new runs, the schedule included.</p>
                  </div>
                )}
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
      <FrictionDialog open={addingFinding} onOpenChange={setAddingFinding} route="/?autoRuns=1" view="Auto-runs" title="Add a finding" layer="z-[60]" />
    </Dialog.Root>
  );
}
