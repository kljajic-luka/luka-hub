// Companion behaviour rules (ADR 0048 decision 7, ADR 0049; report 5.5): the companion
// speaks only on real run events, at most once per 30 s, never while Luka types, and sits
// down on a long run. Pure functions: no DOM, no timers, no React. Not wired into
// LivingBuddy yet: that waits for Phase C's waiting timeline (C4).

/** Settings → Companion. Quiet keeps only the pills that matter; Off hides the companion. */
export type CompanionMode = "on" | "quiet" | "off";
export const COMPANION_MODES: readonly CompanionMode[] = ["on", "quiet", "off"];
export const COMPANION_MODE_KEY = "hub.companion.mode";

export function parseCompanionMode(value: unknown): CompanionMode {
  return value === "quiet" || value === "off" ? value : "on";
}

/** The only things the companion talks about. */
export type CompanionEventKind = "started" | "phase" | "needs-you" | "failed" | "done";

export interface CompanionEvent {
  kind: CompanionEventKind;
  /** When it happened (ms, any monotonic clock). */
  at: number;
  /** The pill text, already built from the event ("Reading auth.ts", "Done · 2 files, tests green"). */
  text: string;
  /** For `phase`: the phase name (plan, edit, test…). The same phase twice is one pill. */
  phase?: string;
}

export interface CompanionPill {
  id: number;
  kind: CompanionEventKind;
  text: string;
  shownAt: number;
  /** When it starts to fade. */
  until: number;
  /** VoiceOver hears needs-you, done and failed only. */
  announce: boolean;
}

export const COMPANION_TIMING = {
  /** At most one started/phase pill in this window; "started" counts, so a run's first step waits. */
  minGapMs: 30_000,
  pillMs: 3600,
  urgentPillMs: 5200,
  /** A run this old is a long run: the sprite stops walking and sits. */
  sitAfterMs: 12_000,
  /** Pills wait this long after the last keystroke. */
  typingHoldMs: 1500
} as const;

const URGENT: readonly CompanionEventKind[] = ["needs-you", "failed", "done"];
export const isUrgentCompanionEvent = (kind: CompanionEventKind): boolean => URGENT.includes(kind);

export interface CompanionPolicy {
  mode: CompanionMode;
  /** When the current run started, or null between runs. */
  runStartedAt: number | null;
  /** The last started/phase pill shown (the rate limit's clock). */
  lastQuietPillAt: number | null;
  lastPhase: string | null;
  /** The newest event that could not be shown yet (typing, or the rate limit). */
  pending: CompanionEvent | null;
  /** Events folded into `pending` since the last pill (a burst is one pill). */
  coalesced: number;
  nextId: number;
}

export function createCompanionPolicy(mode: CompanionMode = "on"): CompanionPolicy {
  return { mode, runStartedAt: null, lastQuietPillAt: null, lastPhase: null, pending: null, coalesced: 0, nextId: 1 };
}

export interface CompanionContext {
  now: number;
  /** When Luka last typed in the composer, or null. */
  lastKeystrokeAt: number | null;
}

export interface CompanionStep {
  policy: CompanionPolicy;
  pill: CompanionPill | null;
}

const isTyping = (ctx: CompanionContext): boolean =>
  ctx.lastKeystrokeAt !== null && ctx.now - ctx.lastKeystrokeAt < COMPANION_TIMING.typingHoldMs;

function allowed(mode: CompanionMode, kind: CompanionEventKind): boolean {
  if (mode === "off") return false;
  if (mode === "quiet") return isUrgentCompanionEvent(kind);
  return true;
}

/** When `event` may show, or null when it may show now. */
function blockedUntil(policy: CompanionPolicy, event: CompanionEvent, ctx: CompanionContext): number | null {
  if (isTyping(ctx)) return ctx.lastKeystrokeAt! + COMPANION_TIMING.typingHoldMs;
  if (isUrgentCompanionEvent(event.kind) || event.kind === "started") return null; // a new run always says so
  if (policy.lastQuietPillAt === null) return null;
  const open = policy.lastQuietPillAt + COMPANION_TIMING.minGapMs;
  return open > ctx.now ? open : null;
}

function show(policy: CompanionPolicy, event: CompanionEvent, ctx: CompanionContext): CompanionStep {
  const urgent = isUrgentCompanionEvent(event.kind);
  const pill: CompanionPill = {
    id: policy.nextId,
    kind: event.kind,
    text: event.text,
    shownAt: ctx.now,
    until: ctx.now + (urgent ? COMPANION_TIMING.urgentPillMs : COMPANION_TIMING.pillMs),
    announce: urgent
  };
  return {
    policy: { ...policy, nextId: policy.nextId + 1, pending: null, coalesced: 0, lastQuietPillAt: urgent ? policy.lastQuietPillAt : ctx.now },
    pill
  };
}

/** Feed one run event. Returns the pill to show now, if any. */
export function offerCompanionEvent(policy: CompanionPolicy, event: CompanionEvent, ctx: CompanionContext): CompanionStep {
  let next = policy;
  if (event.kind === "started") next = { ...next, runStartedAt: event.at, lastPhase: null, pending: null, coalesced: 0 };
  if (event.kind === "done" || event.kind === "failed") next = { ...next, runStartedAt: null, lastPhase: null, pending: null, coalesced: 0 };
  if (event.kind === "phase") {
    // The same phase again is not news.
    if (event.phase !== undefined && event.phase === next.lastPhase) return { policy: next, pill: null };
    next = { ...next, lastPhase: event.phase ?? null };
  }
  if (!allowed(next.mode, event.kind)) return { policy: next, pill: null };
  if (blockedUntil(next, event, ctx) !== null) {
    // An urgent event waiting is never replaced by a quieter one.
    if (next.pending && isUrgentCompanionEvent(next.pending.kind) && !isUrgentCompanionEvent(event.kind)) return { policy: next, pill: null };
    return { policy: { ...next, pending: event, coalesced: next.pending ? next.coalesced + 1 : 0 }, pill: null };
  }
  return show(next, event, ctx);
}

/** Call when `nextCompanionWake` comes due: shows what was held back, if it may show now. */
export function flushCompanion(policy: CompanionPolicy, ctx: CompanionContext): CompanionStep {
  if (!policy.pending) return { policy, pill: null };
  if (!allowed(policy.mode, policy.pending.kind)) return { policy: { ...policy, pending: null, coalesced: 0 }, pill: null };
  if (blockedUntil(policy, policy.pending, ctx) !== null) return { policy, pill: null };
  return show(policy, policy.pending, ctx);
}

/** The time to call `flushCompanion`, or null when nothing waits. */
export function nextCompanionWake(policy: CompanionPolicy, ctx: CompanionContext): number | null {
  if (!policy.pending) return null;
  return blockedUntil(policy, policy.pending, ctx) ?? ctx.now;
}

export function setCompanionMode(policy: CompanionPolicy, mode: CompanionMode): CompanionPolicy {
  return { ...policy, mode, pending: mode === "off" ? null : policy.pending };
}

/** A run older than `sitAfterMs` is a long run: sit and blink, progress lives in the status text. */
export function companionShouldSit(policy: CompanionPolicy, now: number): boolean {
  return policy.runStartedAt !== null && now - policy.runStartedAt >= COMPANION_TIMING.sitAfterMs;
}
