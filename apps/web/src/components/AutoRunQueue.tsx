import { CirclePause, CirclePlay, X } from "lucide-react";
import { declineFinding, pauseAutoRunAccount, requeueFinding, setAutoRunSeats } from "../api.ts";
import type { AutoRunAccountView, AutoRunState } from "../types.ts";
import { codexSeatCopy, nextSeatLine, queueCopy, queueMore, seatState } from "../utils/autoRunStart.ts";
import { CLAUDE_SLOT, CODEX_SLOT, laneLabel, pausedUntilText, quotaLine, sweepLine } from "../utils/autoRunSupervisor.ts";
import { ActionButton, ActionError, type Actions } from "./AutoRunControls.tsx";
import type { StartControl } from "./AutoRunStart.tsx";

/**
 * The queue-first half of the supervisor (agents plan, slice a; ADR 0057): the finding queue
 * with Run next and Run on each finding, then the engines as seats with their status.
 */

export function SlotBadge({ slot, live = false }: { slot: number; live?: boolean }) {
  return (
    <span
      className={`inline-flex h-7 min-w-7 shrink-0 items-center px-1.5 justify-center rounded-md text-meta font-semibold tabular-nums ${
        live ? "bg-accent-tint text-accent-fg" : "bg-surface-raised text-fg-2"
      }`}
    >
      {laneLabel(slot)}
    </span>
  );
}

/**
 * What the next run takes and where it goes, and what waits for Luka. Run starts one run on
 * the chosen finding; Decline keeps a finding as a tombstone; Queue again overrides one.
 */
export function QueueSection({ state, actions, start, now }: { state: AutoRunState; actions: Actions; start: StartControl; now: Date }) {
  const q = state.findings;
  if (!q) return null;
  const sweep = sweepLine(state, now);
  const seat = nextSeatLine(state);
  const more = queueMore(state);
  const blocked = state.killSwitch || start.busy;
  const blockedTitle = state.killSwitch ? "The kill switch is on" : start.busy ? "A start is being checked" : undefined;
  const keys = [...q.needsYou, ...q.next].flatMap((f) => [`decline:${f.id}`, `requeue:${f.id}`]);
  return (
    <section aria-label="Queue" className="px-1">
      <h3 className="text-meta font-semibold uppercase tracking-[0.04em] text-fg-3">Queue</h3>
      <div className="mt-1 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-ui text-fg-2">{queueCopy(state)}</p>
          {seat && <p className={`mt-0.5 text-meta leading-snug ${seat.free ? "text-fg-3" : "font-medium text-attention"}`}>{seat.text}</p>}
        </div>
        <button
          type="button"
          className="btn btn-sm btn-primary hit-44 auto-tap shrink-0"
          disabled={blocked}
          title={blockedTitle ?? "Start one run on the top finding"}
          aria-label="Run next: start one run on the top finding"
          onClick={() => start.begin({ max: 1 })}
        >
          <CirclePlay className="h-3.5 w-3.5" aria-hidden />
          Run next
        </button>
      </div>
      {sweep && <p className="mt-1 text-meta text-fg-3">{sweep}</p>}
      {q.next.length > 0 && (
        <ol className="mt-2 divide-y divide-hairline" aria-label="Next in the queue">
          {q.next.map((f) => (
            <li key={f.id} className="flex items-center gap-1.5 py-1.5">
              <span className="min-w-0 flex-1 py-1 text-ui leading-snug text-fg-2">
                <span className="tabular-nums text-fg-3">{f.label}</span> {f.title}
                {f.proofKind === "browser" && <span className="ml-1 text-caption text-fg-3">(browser proof)</span>}
              </span>
              <button
                type="button"
                className="btn btn-sm hit-44 auto-tap shrink-0"
                disabled={blocked}
                title={blockedTitle ?? `Start one run on ${f.label}`}
                aria-label={`Run ${f.label}`}
                onClick={() => start.begin({ findingId: f.id })}
              >
                Run
              </button>
              <ActionButton actions={actions} k={`decline:${f.id}`} variant="ghost" label={`Decline ${f.label}`} onClick={() => actions.run(`decline:${f.id}`, () => declineFinding(f.id))}>
                <X className="h-3.5 w-3.5" aria-hidden />
              </ActionButton>
            </li>
          ))}
        </ol>
      )}
      {more && <p className="mt-1 text-meta text-fg-3">{more}</p>}
      {q.needsYou.length > 0 && (
        <>
          <h4 className="mt-4 text-meta font-medium text-fg-3">
            Needs you <span className="tabular-nums">({q.needsLuka})</span>
          </h4>
          <ul className="mt-1.5 space-y-1.5" aria-label="Findings that need you">
            {q.needsYou.map((f) => (
              <li key={f.id} className="rounded-lg bg-surface-raised px-3 py-2.5 shadow-[0_0_0_1px_var(--color-hairline)]">
                <div className="text-ui font-medium leading-snug text-fg">
                  <span className="tabular-nums text-fg-3">{f.label}</span> {f.title}
                </div>
                {f.outcome && <p className="mt-0.5 line-clamp-2 text-meta leading-snug text-fg-3">{f.outcome}</p>}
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
        </>
      )}
      <ActionError actions={actions} keys={keys} />
    </section>
  );
}

function seatName(account: AutoRunAccountView): string {
  if (account.slot === CLAUDE_SLOT) return "Sonnet on your Claude plan";
  if (account.slot === CODEX_SLOT) return "Codex on your ChatGPT plan";
  return account.email ?? `Google account ${laneLabel(account.slot)}`;
}

const SIGN_IN_HELP: Record<number, string> = {
  [CLAUDE_SLOT]: "Check or confirm your personal Claude sign-in in Usage so it can take findings.",
  [CODEX_SLOT]: "Sign in to Codex with your ChatGPT plan, then check it in Usage, so it can take findings."
};
const LIMIT_WORDS: Record<number, string> = { [CLAUDE_SLOT]: ", because Claude's limit was reached", [CODEX_SLOT]: ", because Codex's limit was reached" };

/** The line under a seat's name: why it is not taking runs, or what its quota has left. */
function seatDetail(account: AutoRunAccountView, now: Date): { text: string; warn: boolean } | null {
  if (!account.signedIn) {
    return { text: SIGN_IN_HELP[account.slot] ?? "Sign this Google account in from the usage popover so it can take findings.", warn: false };
  }
  if (account.pausedUntil) {
    const why = account.pauseReason === "quota" ? (LIMIT_WORDS[account.slot] ?? ", because Google pushed back") : "";
    return { text: `Paused ${pausedUntilText(account.pausedUntil, now)}${why}.`, warn: account.pauseReason === "quota" };
  }
  const quota = quotaLine(account, now);
  return quota ? { text: quota.text, warn: quota.tone === "warn" } : null;
}

/** The Codex seat's switch: off unless Luka turns it on, with what it does in one line. */
function CodexSeatRow({ state, actions }: { state: AutoRunState; actions: Actions }) {
  const copy = codexSeatCopy(state);
  if (!copy) return null;
  const k = "codex-seat";
  return (
    <div className="mt-1 flex items-center gap-2.5 border-t border-hairline py-2" data-codex-seat={copy.on ? "on" : "off"}>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-ui font-medium text-fg">Codex seat</span>
          <span className="shrink-0 text-meta text-fg-3">{copy.status}</span>
        </div>
        <p className="mt-0.5 text-meta leading-snug text-fg-3">{copy.detail}</p>
      </div>
      <span className="shrink-0">
        <ActionButton
          actions={actions}
          k={k}
          variant={copy.on ? "ghost" : "secondary"}
          disabled={!copy.available}
          label={`${copy.action} the Codex seat`}
          onClick={() => actions.run(k, () => setAutoRunSeats({ codex: !copy.on }))}
        >
          {copy.action}
        </ActionButton>
      </span>
    </div>
  );
}

/**
 * Every engine as a seat, in the order a run looks for one: one row with its place, its state
 * and quota, and Pause or Resume. A working seat's card is above. The Codex switch is last.
 */
export function SeatsSection({ state, actions, now }: { state: AutoRunState; actions: Actions; now: Date }) {
  if (state.accounts.length === 0 && !state.codexSeat) return null;
  return (
    <section aria-label="Seats" className="mt-6 px-1">
      <h3 className="text-meta font-semibold uppercase tracking-[0.04em] text-fg-3">Seats</h3>
      <p className="mt-0.5 text-meta text-fg-3">A run takes the first seat in this order that is free and has usage left.</p>
      <ol className="mt-1 divide-y divide-hairline">
        {state.accounts.map((account, index) => {
          const k = `pause:${account.slot}`;
          const detail = seatDetail(account, now);
          const working = Boolean(account.liveRunId);
          return (
            <li key={account.slot} className="flex items-center gap-2.5 py-2" data-seat={laneLabel(account.slot)}>
              <span className="w-3 shrink-0 text-right text-meta tabular-nums text-fg-3" aria-label={`Seat ${index + 1}`}>
                {index + 1}
              </span>
              <SlotBadge slot={account.slot} live={working} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-ui font-medium text-fg">{seatName(account)}</span>
                  <span className="shrink-0 text-meta tabular-nums text-fg-3">{seatState(account)}</span>
                </div>
                {detail && <p className={`mt-0.5 text-meta leading-snug ${detail.warn ? "font-medium text-attention" : "text-fg-3"}`}>{detail.text}</p>}
              </div>
              {account.signedIn && !working && (
                <span className="shrink-0">
                  {account.pausedUntil ? (
                    <ActionButton actions={actions} k={k} label={`Resume ${laneLabel(account.slot)}`} onClick={() => actions.run(k, () => pauseAutoRunAccount(account.slot, { resume: true }))}>
                      <CirclePlay className="h-3.5 w-3.5" aria-hidden />
                      Resume
                    </ActionButton>
                  ) : (
                    <ActionButton actions={actions} k={k} variant="ghost" label={`Pause ${laneLabel(account.slot)} for 24 hours`} onClick={() => actions.run(k, () => pauseAutoRunAccount(account.slot, { hours: 24 }))}>
                      <CirclePause className="h-3.5 w-3.5" aria-hidden />
                      Pause 24 h
                    </ActionButton>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <CodexSeatRow state={state} actions={actions} />
      <ActionError actions={actions} keys={[...state.accounts.map((a) => `pause:${a.slot}`), "codex-seat"]} />
    </section>
  );
}
