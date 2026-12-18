// Companion behaviour rules (ADR 0048 decision 7, ADR 0049; report 5.5): the companion
// speaks only on real run events, at most once per 30 s, never while Luka types, and sits
// down on a long run. With Calm UI it also holds the limits every optional effect obeys
// (ADR 0066 slice 02, at the end of this file). Pure functions: no DOM, no timers, no React.
import { FIDGETS } from "../mascot/rig/idleSpec.ts";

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

// ---- Flourish limits (ADR 0066 slice 02) -------------------------------------------------
//
// A flourish is an effect nobody would miss: a hop, a nod, a wave, a walk along the edge, the
// success tap, the sent and done sounds. Each one asks first, and `decideFlourish` answers at
// once. A held flourish is dropped, never queued, and nothing else waits for the answer: the
// status line, the pose, VoiceOver and notifications are set by their own code and never ask.
// An alert (Needs you, a failure) asks only so that one event cannot ring twice; no limit,
// freeze or cap holds it back. `motion/governor.ts` supplies the live context and the storage.

export type FlourishChannel = "visual" | "haptic" | "sound";

export interface FlourishRule {
  channel: FlourishChannel;
  /** `big` shares one cap across every surface. `alert` carries news, so only a repeat of the same event holds it. */
  tier: "big" | "small" | "alert";
  /** Quiet time since the last effect of the same group and channel. */
  cooldownMs: number;
  /** Effects with the same group share a cooldown, so a batch of finishes is one celebration. */
  group?: string;
  /** How often one event may play it. Default 1. */
  perEvent?: number;
  /** Interchangeable versions; the same one never plays twice in a row. */
  variants?: readonly string[];
}

/** At most this many big moments in any 24 hours, and this far apart (ADR 0066). */
export const BIG_MOMENTS_PER_DAY = 6;
export const BIG_MOMENT_GAP_MS = 30 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** Decoration stays still this long after a keystroke and after a scroll (ADR 0066). */
export const FLOURISH_TYPING_HOLD_MS = COMPANION_TIMING.typingHoldMs;
export const FLOURISH_READING_HOLD_MS = 3000;

export const FLOURISHES = {
  /** Soot's hop after a long run. */
  "finish-hop": { channel: "visual", tier: "big", group: "finish", cooldownMs: 30_000 },
  /** Soot's small nod after a short run, or when the hop is used up. */
  "finish-nod": { channel: "visual", tier: "small", group: "finish", cooldownMs: 30_000 },
  /** Soot waking, hopping and holding the summary card when Luka is back (ADR 0066 slice 09). */
  "return-card": { channel: "visual", tier: "big", group: "finish", cooldownMs: 30_000 },
  /** The raised hand waving again. The pose and the line stay for as long as the question does. */
  "needs-you-wave": { channel: "visual", tier: "small", cooldownMs: 15_000, perEvent: 3 },
  /** Soot walking along the message bar (the phone layout). */
  stroll: { channel: "visual", tier: "small", cooldownMs: 0 },
  /** Soot looking at Luka once, ten seconds into a wait for the first words (ADR 0066 slice 08). */
  "wait-glance": { channel: "visual", tier: "small", cooldownMs: 0 },
  /** Soot's small squash when Luka taps him at rest, and nothing else (ADR 0075 F22). */
  "rest-boop": { channel: "visual", tier: "small", cooldownMs: 1_500 },
  /** One of Soot's eight fidgets at rest, every 2 to 4 minutes (ADR 0066 slice 07). */
  fidget: { channel: "visual", tier: "small", cooldownMs: 120_000, variants: FIDGETS },
  "finish-tap": { channel: "haptic", tier: "small", cooldownMs: 30_000 },
  "failed-tap": { channel: "haptic", tier: "alert", cooldownMs: 0 },
  "sent-sound": { channel: "sound", tier: "small", cooldownMs: 0 },
  "done-sound": { channel: "sound", tier: "small", cooldownMs: 10_000 },
  "needs-you-sound": { channel: "sound", tier: "alert", cooldownMs: 0 }
} as const satisfies Record<string, FlourishRule>;

export type FlourishId = keyof typeof FLOURISHES;

/** What each effect is called when Luka marks it. */
export const FLOURISH_NAMES: Record<FlourishId, string> = {
  "finish-hop": "Soot's hop",
  "finish-nod": "Soot's nod",
  "return-card": "Soot's welcome back",
  "needs-you-wave": "Soot's wave",
  stroll: "Soot's walk",
  "wait-glance": "Soot's glance",
  "rest-boop": "Soot's tap reaction",
  fidget: "Soot's fidget",
  "finish-tap": "the done tap",
  "failed-tap": "the failed tap",
  "sent-sound": "the sent sound",
  "done-sound": "the done sound",
  "needs-you-sound": "the needs-you sound"
};

export type FlourishHold =
  | "repeat" // this event already had it
  | "no-event" // a big moment needs a real event behind it
  | "companion" // Quiet, Off or hidden for the session
  | "reduce-motion"
  | "hidden"
  | "unfocused"
  | "power"
  | "typing"
  | "reading"
  | "selecting"
  | "keyboard" // a key press caused it (ADR 0048 P7)
  | "cooldown"
  | "cap";

export interface FlourishContext {
  /** Wall clock: the caps outlive a reload. */
  now: number;
  companion: CompanionMode;
  reducedMotion: boolean;
  hidden: boolean;
  focused: boolean;
  /** Low Power Mode or thermal pressure. */
  powerSaving: boolean;
  lastTypedAt: number | null;
  lastScrolledAt: number | null;
  selecting: boolean;
  /** The result of a key press is still arriving. */
  keyboard: boolean;
}

export interface FlourishCount {
  fired: number;
  annoying: number;
  held: Partial<Record<FlourishHold, number>>;
}

/** Everything the limits remember, on this device only. No streak, no day count, no content. */
export interface FlourishBook {
  /** When the big moments of the last 24 hours fired. */
  big: number[];
  /** When each channel and group last fired. */
  last: Record<string, number>;
  variant: Record<string, string>;
  /** `effect|event` for the latest events, oldest first. */
  events: string[];
  latest: { effect: string; at: number; marked: boolean } | null;
  counts: Record<string, FlourishCount>;
}

const EVENTS_KEPT = 64;

export function createFlourishBook(): FlourishBook {
  return { big: [], last: {}, variant: {}, events: [], latest: null, counts: {} };
}

/** Why decoration must hold still right now, or null. Nothing here depends on the effect. */
export function flourishFreeze(ctx: FlourishContext): FlourishHold | null {
  if (ctx.hidden) return "hidden";
  if (!ctx.focused) return "unfocused";
  if (ctx.powerSaving) return "power";
  // A clock set back must not freeze Soot until it catches up.
  const within = (at: number | null, ms: number) => at !== null && at <= ctx.now && ctx.now - at < ms;
  if (within(ctx.lastTypedAt, FLOURISH_TYPING_HOLD_MS)) return "typing";
  if (within(ctx.lastScrolledAt, FLOURISH_READING_HOLD_MS)) return "reading";
  if (ctx.selecting) return "selecting";
  return null;
}

/** When a typing or reading freeze ends by itself. The other holds end with an event. */
export function flourishFreezeEnds(ctx: FlourishContext): number | null {
  const hold = flourishFreeze(ctx);
  if (hold === "typing") return ctx.lastTypedAt! + FLOURISH_TYPING_HOLD_MS;
  if (hold === "reading") return ctx.lastScrolledAt! + FLOURISH_READING_HOLD_MS;
  return null;
}

export interface FlourishVerdict {
  granted: boolean;
  held: FlourishHold | null;
  variant: string | null;
  book: FlourishBook;
}

const lane = (effect: string, rule: FlourishRule): string => `${rule.channel}:${rule.group ?? effect}`;

function holdFor(book: FlourishBook, effect: string, rule: FlourishRule, ctx: FlourishContext, event: string | undefined): FlourishHold | null {
  if (event !== undefined) {
    const key = `${effect}|${event}`;
    if (book.events.filter((e) => e === key).length >= (rule.perEvent ?? 1)) return "repeat";
  }
  if (rule.tier === "alert") return null;
  if (rule.tier === "big" && event === undefined) return "no-event";
  if (rule.channel === "visual") {
    if (ctx.companion !== "on") return "companion";
    if (ctx.reducedMotion) return "reduce-motion";
    if (ctx.keyboard) return "keyboard";
  }
  // Sounds are for a window Luka is not looking at; they follow their own switch and cooldown.
  if (rule.channel !== "sound") {
    const freeze = flourishFreeze(ctx);
    if (freeze) return freeze;
  }
  const last = book.last[lane(effect, rule)];
  if (last !== undefined && ctx.now - last < rule.cooldownMs) return "cooldown";
  if (rule.tier === "big") {
    if (book.big.length >= BIG_MOMENTS_PER_DAY) return "cap";
    if (book.big.some((at) => ctx.now - at < BIG_MOMENT_GAP_MS)) return "cooldown";
  }
  return null;
}

/** Drops big moments older than a day, and pulls times from a clock since set back to now. */
function settleBook(book: FlourishBook, now: number): FlourishBook {
  return {
    ...book,
    big: book.big.map((at) => Math.min(at, now)).filter((at) => now - at < DAY_MS),
    last: Object.fromEntries(Object.entries(book.last).map(([k, at]) => [k, Math.min(at, now)]))
  };
}

/** May this effect play now? Answers at once; `book` is what to remember either way. */
export function decideFlourish(
  before: FlourishBook,
  effect: string,
  rule: FlourishRule,
  ctx: FlourishContext,
  opts: { event?: string; random?: () => number } = {}
): FlourishVerdict {
  const book = settleBook(before, ctx.now);
  const count = book.counts[effect] ?? { fired: 0, annoying: 0, held: {} };
  const held = holdFor(book, effect, rule, ctx, opts.event);
  if (held) {
    const counts = { ...book.counts, [effect]: { ...count, held: { ...count.held, [held]: (count.held[held] ?? 0) + 1 } } };
    return { granted: false, held, variant: null, book: { ...book, counts } };
  }
  let variant: string | null = null;
  if (rule.variants?.length) {
    const fresh = rule.variants.length > 1 ? rule.variants.filter((v) => v !== book.variant[effect]) : rule.variants;
    variant = fresh[Math.min(fresh.length - 1, Math.floor((opts.random ?? Math.random)() * fresh.length))]!;
  }
  return {
    granted: true,
    held: null,
    variant,
    book: {
      big: rule.tier === "big" ? [...book.big, ctx.now] : book.big,
      last: { ...book.last, [lane(effect, rule)]: ctx.now },
      variant: variant === null ? book.variant : { ...book.variant, [effect]: variant },
      events: opts.event === undefined ? book.events : [...book.events, `${effect}|${opts.event}`].slice(-EVENTS_KEPT),
      latest: { effect, at: ctx.now, marked: false },
      counts: { ...book.counts, [effect]: { ...count, fired: count.fired + 1 } }
    }
  };
}

/** An effect older than this is not the one Luka means. */
export const ANNOYING_WINDOW_MS = 10 * 60_000;

/** "That effect was annoying": counts the last effect once. Changes no setting and no limit. */
export function markAnnoying(book: FlourishBook, now: number): { book: FlourishBook; effect: string | null; counted: boolean } {
  const latest = book.latest;
  if (!latest || now - latest.at > ANNOYING_WINDOW_MS) return { book, effect: null, counted: false };
  if (latest.marked) return { book, effect: latest.effect, counted: false };
  const count = book.counts[latest.effect] ?? { fired: 0, annoying: 0, held: {} };
  return {
    effect: latest.effect,
    counted: true,
    book: {
      ...book,
      latest: { ...latest, marked: true },
      counts: { ...book.counts, [latest.effect]: { ...count, annoying: count.annoying + 1 } }
    }
  };
}
