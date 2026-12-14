import type { AutoRunJobPick, AutoRunPickOption, AutoRunView, OutcomeVerdict } from "../types.ts";

/**
 * Pure helpers for Auto-runs in the app (ADR 0065): the card under the pill, the bar in a
 * job's thread, and the verdict helpers the morning brief still uses. What a line says is
 * the server's (`glance`); this file only formats clocks, keeps the pick and the add row.
 */

/** Luka's note can be this long, and all of it reaches the agent. */
export const NOTE_MAX = 4000;

/** "now", "4 min", "1 h 12 min". */
export function elapsed(fromIso: string, to: Date | string | number = new Date()): string {
  const end = typeof to === "string" ? Date.parse(to) : typeof to === "number" ? to : to.getTime();
  const ms = end - Date.parse(fromIso);
  if (!Number.isFinite(ms) || ms < 60_000) return "now";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}

/** "6:37 PM", on this device's clock. */
export function clockTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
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

// ---- The pick behind "Auto": agent, model and thinking, for one job ----

const EFFORT_WORD: Record<NonNullable<AutoRunJobPick["effort"]>, string> = { low: "Low", medium: "Medium", high: "High" };
export const EFFORTS = ["low", "medium", "high"] as const;

export function effortWord(effort: AutoRunJobPick["effort"]): string {
  return EFFORT_WORD[effort ?? "high"];
}

/** The pick for an agent as it would run: what Luka chose, else that agent's own default. */
export function pickFor(option: AutoRunPickOption, pick: AutoRunJobPick | null): Required<AutoRunJobPick> {
  const mine = pick?.agent === option.agent ? pick : null;
  const model = mine?.model && option.models.some((m) => m.id === mine.model) ? mine.model : option.defaultModel;
  return { agent: option.agent, model, effort: mine?.effort ?? option.defaultEffort };
}

/** "Sonnet 5.5 · High", the right side of an agent's row. */
export function pickLine(option: AutoRunPickOption, pick: AutoRunJobPick | null): string {
  const p = pickFor(option, pick);
  const model = option.models.find((m) => m.id === p.model)?.label ?? p.model;
  return `${model} · ${effortWord(p.effort)}`;
}

/** What the chip by the input says: "Auto", or the agent's name. */
export function pickChip(pick: AutoRunJobPick | null, options: AutoRunPickOption[]): string {
  if (!pick) return "Auto";
  return options.find((o) => o.agent === pick.agent)?.name ?? "Auto";
}

// ---- A job Luka just added: it is on the card before the server answers ----

export interface PendingAdd {
  id: string;
  note: string;
  pick: AutoRunJobPick | null;
  origin?: { threadId: string; messageId: string };
  status: "sending" | "failed" | "joined";
  /** Why the server refused it. */
  error?: string;
}

/** The note's first words, as the server would clip them until a real title is written. */
export function pendingTitle(note: string, max = 40): string {
  const s = note.replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const room = s.slice(0, max - 1);
  const cut = room.lastIndexOf(" ");
  return `${(cut >= max * 0.5 ? room.slice(0, cut) : room).replace(/[\s,;:.(-]+$/u, "")}…`;
}

export function noteProblem(note: string): string | null {
  const n = note.trim();
  if (n.length < 3) return "Say in a few words what should be fixed.";
  if (n.length > NOTE_MAX) return `Keep it under ${NOTE_MAX.toLocaleString("en-US")} characters.`;
  return null;
}

export function foundLine(n: number): string {
  return n === 1 ? "1 problem found" : `${n} problems found`;
}

// ---- Per-button action state: pending, failed with retry ----

export interface ActionEntry {
  status: "pending" | "failed";
  error?: string;
}

export type ActionState = Record<string, ActionEntry>;

export type ActionEvent = { type: "start"; key: string } | { type: "done"; key: string } | { type: "fail"; key: string; error: string } | { type: "clear"; key: string };

export function actionReducer(state: ActionState, ev: ActionEvent): ActionState {
  const next = { ...state };
  switch (ev.type) {
    case "start":
      next[ev.key] = { status: "pending" };
      return next;
    case "fail":
      next[ev.key] = { status: "failed", error: ev.error };
      return next;
    case "done":
    case "clear":
      delete next[ev.key];
      return next;
    default:
      return state;
  }
}

// ---- A job's own thread: the bar above the composer ----

/** Who is working, by the name Luka knows: "Claude", "Gemini", "Codex". Never a seat. */
export function agentName(run: Pick<AutoRunView, "agent">): string {
  return run.agent?.family ?? "The agent";
}

/** Steer placeholder and hint for a run, by whether it is live or picks up again. */
export function steerCopy(run: Pick<AutoRunView, "agent" | "status">): { placeholder: string; hint: string } {
  const who = agentName(run);
  return run.status === "running"
    ? { placeholder: `Steer ${who}…`, hint: `${who} pauses, reads this, and carries on in the same conversation.` }
    : { placeholder: `Steer ${who}…`, hint: `${who} picks up where it ${run.status === "stopped" ? "stopped" : "left off"}, then goes through the checks and the merge gate again.` };
}

const STEP_OF: Record<NonNullable<AutoRunView["phase"]>, string> = {
  preparing: "Building",
  building: "Building",
  checking: "Checking",
  publishing: "Checking",
  "waiting-ci": "Checking",
  reviewing: "Checking",
  merging: "Merging"
};

/** The bar's one line: the model, then where the job is or how it ended. */
export function threadBarLine(run: AutoRunView, now: Date | number = new Date()): { who: string; text: string } {
  const who = run.agent?.model ?? agentName(run);
  if (run.revert?.status === "running") return { who, text: "Undoing it" };
  if (run.status === "running") return { who, text: `${STEP_OF[run.phase ?? "preparing"]} · ${elapsed(run.startedAt, now)}` };
  return { who, text: (run.end?.sentence ?? "Finished").replace(/\.$/, "") };
}

// ---- Day-14 verdicts and the attention timer (ADR 0032 slice 5), used by the morning brief ----

export const VERDICT_OPTIONS: ReadonlyArray<{ value: OutcomeVerdict; label: string }> = [
  { value: "kept_noticed", label: "Kept & noticed" },
  { value: "kept_unnoticed", label: "Kept, no difference noticed" },
  { value: "undo_dislike", label: "Undo / dislike" },
  { value: "not_seen", label: "Haven't seen yet" }
];

export const VERDICT_TEXT: Record<OutcomeVerdict, string> = {
  kept_noticed: "kept & noticed",
  kept_unnoticed: "kept, no difference noticed",
  undo_dislike: "undo / dislike",
  not_seen: "haven't seen yet"
};

/**
 * Pure active-owner attention timer (R12): accumulates visible active interaction ms
 * while ignoring hidden tabs and idle gaps longer than `idleMs` (default 2 min).
 */
export function createAttentionTimer(opts: { now?: () => number; idleMs?: number; visible?: () => boolean } = {}) {
  const now = opts.now ?? (() => Date.now());
  const idleMs = opts.idleMs ?? 120_000;
  const visible = opts.visible ?? (() => (typeof document === "undefined" ? true : document.visibilityState === "visible"));
  let running = false;
  let lastTick = 0;
  let lastActivity = 0;
  let accumulated = 0;

  const commit = (at: number) => {
    if (!running || !visible()) {
      lastTick = at;
      return;
    }
    const boundedEnd = Math.min(at, lastActivity + idleMs);
    if (boundedEnd > lastTick) accumulated += boundedEnd - lastTick;
    lastTick = at;
  };

  return {
    start() {
      const at = now();
      running = true;
      lastTick = at;
      lastActivity = at;
    },
    touch() {
      const at = now();
      if (running) commit(at);
      else {
        running = true;
        lastTick = at;
      }
      lastActivity = at;
    },
    pause() {
      if (!running) return;
      commit(now());
      running = false;
    },
    take(): number {
      const at = now();
      if (running) commit(at);
      lastActivity = at;
      const out = Math.round(accumulated);
      accumulated = 0;
      return out;
    },
    peek(): number {
      const at = now();
      if (!running || !visible()) return Math.round(accumulated);
      const boundedEnd = Math.min(at, lastActivity + idleMs);
      return Math.round(accumulated + Math.max(0, boundedEnd - lastTick));
    }
  };
}
