import type { AutoRunStartReason, AutoRunStartStepId, AutoRunStartView, AutoRunState } from "../types.ts";
import { CLAUDE_SLOT, CODEX_SLOT, laneLabel, pausedUntilText } from "./autoRunSupervisor.ts";

/**
 * "Start tells the truth" (agents plan, slice a; ADR 0057): what a Start click shows. The
 * checks tick as a list while it runs; when nothing started, each seat's reason stays as one
 * line with at most one action that fixes it.
 */

export const START_STEP_LABEL: Record<AutoRunStartStepId, string> = {
  kill_switch: "Kill switch",
  identity: "GitHub identity",
  seats: "Seats",
  quota: "Quota and cap",
  main: "Latest main",
  claim: "Claim a finding"
};

const STEP_ORDER: AutoRunStartStepId[] = ["kill_switch", "identity", "seats", "quota", "main", "claim"];

/** How long reasons stay on the sheet after a Start that started nothing. */
export const START_REASONS_STAY_MS = 15 * 60_000;

export interface ChecklistRow {
  id: AutoRunStartStepId;
  label: string;
  /** `active` is the check running now. */
  status: "ok" | "failed" | "active" | "pending";
  detail?: string;
}

/** The checklist's rows. With no server state yet (the click just happened), the first check is running. */
export function checklistRows(start: AutoRunStartView | null): ChecklistRow[] {
  const steps = start?.steps ?? STEP_ORDER.map((id) => ({ id, status: "pending" as const }));
  const checking = !start || start.status === "checking";
  const firstPending = steps.findIndex((s) => s.status === "pending");
  const stopped = steps.some((s) => s.status === "failed");
  return steps.map((s, i) => ({
    id: s.id,
    label: START_STEP_LABEL[s.id] ?? s.id,
    status: s.status === "pending" ? (checking && !stopped && i === firstPending ? "active" : "pending") : s.status,
    ...("detail" in s && s.detail ? { detail: s.detail } : {})
  }));
}

/** A seat as a sentence names it when a run goes there: "Claude Sonnet", "A1". */
export function seatName(slot: number): string {
  return slot === CLAUDE_SLOT ? "Claude Sonnet" : laneLabel(slot);
}

/** "at 7:18 PM", "tomorrow at 9:00 AM", "on Dec 14 at 9:00 AM". */
export function whenText(iso: string, now: Date): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `at ${time}`;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toDateString() === d.toDateString();
  return tomorrow ? `tomorrow at ${time}` : `on ${d.toLocaleDateString([], { month: "short", day: "numeric" })} at ${time}`;
}

export type StartAction =
  | { kind: "add_finding"; label: string }
  | { kind: "resume"; label: string; slot: number }
  | { kind: "raise_cap"; label: string; cap: number }
  | { kind: "open_usage"; label: string };

export interface StartLine {
  key: string;
  text: string;
  tone: "plain" | "error";
  action?: StartAction;
}

const WINDOW_WORDS = { "5h": "5-hour window", week: "weekly window" } as const;
const MAX_CAP = 15;

/** One reason as Luka reads it, with the one action that fixes it where there is one. */
export function reasonLine(r: AutoRunStartReason, state: AutoRunState, now: Date, findingId?: number): StartLine {
  const seat = laneLabel(r.slot);
  const key = `${r.code}:${r.slot}`;
  switch (r.code) {
    case "empty_queue": {
      if (findingId !== undefined) return { key: "empty_queue", text: `F${findingId} was already taken by another run.`, tone: "plain" };
      const checking = state.sweep?.status === "running";
      return {
        key: "empty_queue",
        text: checking ? "The queue is empty. Checking main for new findings." : "The queue is empty.",
        tone: "plain",
        action: { kind: "add_finding", label: "Add a finding" }
      };
    }
    case "paused_by_luka":
      return { key, text: `${seat} is paused ${r.until ? pausedUntilText(r.until, now) : "for now"}.`, tone: "plain", action: { kind: "resume", label: "Resume", slot: r.slot } };
    case "paused_for_quota":
      return {
        key,
        text: `${seat} hit its limit.${r.until ? ` It resets ${whenText(r.until, now)}.` : ""}`,
        tone: "plain",
        action: { kind: "resume", label: "Resume anyway", slot: r.slot }
      };
    case "low_quota": {
      if (!r.quota) return { key, text: r.text, tone: "plain" };
      const window = r.quota.window ? WINDOW_WORDS[r.quota.window] : "quota";
      return {
        key,
        text: r.quota.neededPercent === 0 ? `${seat} has used its ${window} quota.${r.until ? ` It resets ${whenText(r.until, now)}.` : ""}` : `${seat} has ${r.quota.leftPercent}% left of its ${window} and a run needs ${r.quota.neededPercent}%.${r.until ? ` It resets ${whenText(r.until, now)}.` : ""}`,
        tone: "plain"
      };
    }
    case "cap":
      return {
        key: "cap",
        text: `Today's cap of ${state.cap} is used up.`,
        tone: "plain",
        ...(state.cap < MAX_CAP ? { action: { kind: "raise_cap" as const, label: `Raise the cap to ${state.cap + 1}`, cap: state.cap + 1 } } : {})
      };
    case "not_signed_in":
      return {
        key,
        text:
          r.slot === CLAUDE_SLOT
            ? "Check or confirm your personal Claude sign-in in Usage."
            : r.slot === CODEX_SLOT
              ? "Codex is not signed in with your ChatGPT plan. Check it in Usage."
              : `${seat} is not signed in.`,
        tone: "plain",
        action: { kind: "open_usage" as const, label: "Open Usage" }
      };
    case "working":
      return { key, text: `${seat} is already working.`, tone: "plain" };
    default:
      return { key, text: r.text, tone: "plain" };
  }
}

/** A reason stays on the sheet only while it is still the case (Resume makes its line go). */
export function reasonStillTrue(r: AutoRunStartReason, state: AutoRunState, now: Date, findingId?: number): boolean {
  const account = state.accounts.find((a) => a.slot === r.slot);
  switch (r.code) {
    case "not_signed_in":
      return !account?.signedIn;
    case "paused_by_luka":
    case "paused_for_quota":
      return Boolean(account?.pausedUntil && Date.parse(account.pausedUntil) > now.getTime());
    case "working":
      return Boolean(account?.liveRunId);
    case "low_quota":
      if (r.until && Date.parse(r.until) <= now.getTime()) return false;
      return account?.quota ? account.quota.belowMinimum : true;
    case "cap":
      return state.usedToday >= state.cap;
    case "empty_queue":
      return findingId !== undefined || (state.findings?.queued ?? 0) === 0;
    default:
      return true;
  }
}

/**
 * What a finished Start that started nothing leaves on the sheet: the check that failed
 * outright (kill switch, identity), or one line per reason that still holds. The same reason
 * for several seats (an empty queue, the cap) is said once.
 */
export function startLines(start: AutoRunStartView, state: AutoRunState, now: Date): StartLine[] {
  const lines: StartLine[] = [];
  const failed = start.steps.find((s) => s.status === "failed");
  if (failed && start.reasons.length === 0) {
    if (failed.id !== "kill_switch" || state.killSwitch) {
      lines.push({ key: `step:${failed.id}`, text: failed.detail ?? `${START_STEP_LABEL[failed.id]} failed.`, tone: failed.id === "kill_switch" ? "plain" : "error" });
    }
  }
  for (const r of start.reasons) {
    if (!reasonStillTrue(r, state, now, start.findingId)) continue;
    const line = reasonLine(r, state, now, start.findingId);
    if (!lines.some((l) => l.key === line.key)) lines.push(line);
  }
  return lines;
}

export type StartPanelMode = "hidden" | "checking" | "reasons";

/**
 * Whether the start panel shows, and as what. A Start that ended in a run gives way to the
 * live run; one that ended without a run keeps its reasons until they stop being true, Luka
 * dismisses them, or they are 15 minutes old.
 */
export function startPanelMode(o: { start: AutoRunStartView | null | undefined; clicked: boolean; lines: number; dismissedAt: string | null; now: Date }): StartPanelMode {
  if (o.clicked) return "checking";
  const start = o.start;
  if (!start) return "hidden";
  if (start.status === "checking") return "checking";
  if (start.runIds.length > 0 || o.lines === 0 || o.dismissedAt === start.at) return "hidden";
  return o.now.getTime() - Date.parse(start.at) > START_REASONS_STAY_MS ? "hidden" : "reasons";
}

/** The panel's heading while it checks. */
export function startTitle(findingId: number | undefined, mode: StartPanelMode): string {
  if (mode === "reasons") return findingId !== undefined ? `F${findingId} did not start` : "Nothing started";
  return findingId !== undefined ? `Starting F${findingId}` : "Starting a run";
}

/** Where the next single run goes: "Runs on Claude Sonnet", or why no seat is free. Null on an older server. */
export function nextSeatLine(state: AutoRunState): { text: string; free: boolean } | null {
  const next = state.nextSeat;
  if (!next) return null;
  return next.slot === null ? { text: next.reason, free: false } : { text: `Runs on ${seatName(next.slot)}`, free: true };
}

/** The queue in one line: nothing, one, or many ready, then what is being fixed. */
export function queueCopy(state: AutoRunState): string {
  const q = state.findings;
  if (!q) return "";
  const ready = Math.max(0, q.queued - q.waitingForBrowser);
  const parts = [ready === 0 ? "Nothing is queued" : ready === 1 ? "1 finding is ready" : `${ready} findings are ready`];
  if (q.claimed) parts.push(`${q.claimed} being fixed`);
  if (q.waitingForBrowser) parts.push(`${q.waitingForBrowser} wait${q.waitingForBrowser === 1 ? "s" : ""} for browser proofs`);
  return `${parts.join(" · ")}.`;
}

/** "and 4 more" under a list that shows only the top of the queue. */
export function queueMore(state: AutoRunState): string | null {
  const q = state.findings;
  if (!q) return null;
  const hidden = q.queued - q.next.length;
  return hidden > 0 ? `and ${hidden} more` : null;
}

/** A seat's state in a word or two, for its row. */
/**
 * The Codex seat's switch, as the seat list says it: what it is now, and what turning it on
 * does. Null on an older server.
 */
export function codexSeatCopy(state: Pick<AutoRunState, "codexSeat">): { on: boolean; available: boolean; status: string; detail: string; action: string } | null {
  const seat = state.codexSeat;
  if (!seat) return null;
  if (!seat.available) {
    return { on: false, available: false, status: "Off", detail: "Codex is not set up on this hub, so it cannot be a seat.", action: "Turn on" };
  }
  return seat.on
    ? { on: true, available: true, status: "On", detail: "Codex is the last seat, on your ChatGPT plan. A run can start on it, or move to it when another seat hits its limit.", action: "Turn off" }
    : { on: false, available: true, status: "Off", detail: "When on, Codex joins as the last seat, on your ChatGPT plan. A run can then start on it, or move to it when another seat hits its limit.", action: "Turn on" };
}

export function seatState(account: { signedIn: boolean; pausedUntil: string | null; liveRunId: string | null; finding: { label: string } | null }): string {
  if (!account.signedIn) return "Not signed in";
  if (account.liveRunId) return account.finding ? `Working on ${account.finding.label}` : "Working";
  return account.pausedUntil ? "Paused" : "Idle";
}

const QUEUE_NOTE_MAX = 280;

/**
 * The note "Queue as Auto Run" starts from: the text Luka selected in the message, else the
 * message's first 280 characters, on one line. He can edit it before it is sent.
 */
export function queueNoteFrom(selection: string, content: string): string {
  const flat = (s: string) => s.replace(/\s+/g, " ").trim();
  const text = flat(selection) || flat(content);
  if (text.length <= QUEUE_NOTE_MAX) return text;
  const cut = text.slice(0, QUEUE_NOTE_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > QUEUE_NOTE_MAX * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
