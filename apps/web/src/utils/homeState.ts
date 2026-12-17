/**
 * One state for Home (ADR 0067, Calm slice 10a). Home's lists each kept part of the truth:
 * `statusQueues` leaves out errors, archived and auto-run threads, `getResumableThreads` keeps one
 * reason per thread, and `inboxThreads` drops whatever the lists above it show. Rendering any one
 * of them loses a fact. This module joins independent facts by their source identity and derives,
 * from that alone, what Home leads with, what else is urgent, the warning, the Inbox rows and their
 * counts.
 *
 * Pure: no React, no fetch, no clock of its own. `homeSources.ts` turns the app's existing
 * state into facts; nothing here reads copy to decide anything.
 *
 * The rules that must never break (the slice's stop conditions):
 * - An unresolved fact never disappears and never appears twice (one fact per key, one row per
 *   thread, every fact on some row).
 * - Home never says "clear" while a required source is loading, stale or offline.
 * - Home answers or retries in one tap only what the hub offered (slice 10c), one decision at a
 *   time, and never while the offer's source is not current.
 */
import type { HomeCommandPhase, HomeCommandState } from "./homeCommands.ts";
import type { HomeAnswerOffer, HomeRetryOffer } from "../shared/types/homeActions.ts";
import type { BriefActionLine } from "../shared/types/morningOffer.ts";

/** How much a source's last answer can be trusted right now. */
export type Freshness = "loading" | "current" | "stale" | "offline" | "unavailable";

/**
 * Where a fact came from. Each has one owner in the app today (see `HOME_SOURCE_OWNERS` in
 * `homeSources.ts`); nothing here fetches.
 */
export type HomeSourceId = "threads" | "activity" | "worktrees" | "drafts" | "autoRuns" | "health" | "usage" | "brief";

export interface HomeSource {
  id: HomeSourceId;
  /** Who loads it today: a component, a hook or the App poll, and the route behind it. */
  owner: string;
  freshness: Freshness;
  /** Clear needs this source current. Usage is a warning, never a gate, so it is not required. */
  required: boolean;
}

/** What an action opens: existing identifiers only, never a generated row ID. */
export interface HomeTarget {
  workspaceId?: string;
  threadId?: string;
  runId?: string;
  jobId?: number;
  reviewId?: string;
  agent?: string;
  briefDate?: string;
}

export type HomeFactKind =
  // An agent cannot run at all (the Claude `--bare` alarm, ADR 0051).
  | "health-blocker"
  // A thread waits on a question or a plan (the hub's status store, ADR 0048 A5).
  | "wait"
  // The auto-run supervisor waits on Luka (ADR 0065). Kept apart from threads.
  | "auto-run-needs-you"
  // A thread's run failed and nobody has looked.
  | "failure"
  | "working"
  | "auto-run-working"
  // The day's brief, offered on Home by this surface (slice 10d): it may lead.
  | "brief"
  // A brief still waiting for a verdict, in Inbox only: never an interruption.
  | "brief-inbox"
  | "proposal"
  | "uncommitted"
  | "ready-to-merge"
  // The hub's older "awaiting reply" set, when the status store does not say needs-you.
  | "needs-reply"
  | "stopped"
  | "review-update"
  | "unsent-draft"
  | "usage-exhausted"
  | "usage-warning"
  | "health-warning"
  | "auto-run-sign-in";

/** A typed command for the owner of the action. Home never parses a label to pick one. */
export type HomeAction =
  | "open-thread"
  | "answer-in-thread"
  | "review-diff"
  | "review-proposals"
  | "inspect-auto-run"
  | "open-usage"
  | "open-health"
  | "open-brief"
  // Slice 10d: put the offered brief off for the day. Never a verdict.
  | "brief-later"
  | "resume-draft"
  // Slice 10c: what the hub offered in one tap, and the failure's own view when it did not.
  | "answer-on-home"
  | "retry-turn"
  | "inspect-failure";

export interface HomeFact {
  source: HomeSourceId;
  /** Stable source identity: the same thing reported twice has the same key. */
  key: string;
  kind: HomeFactKind;
  target?: HomeTarget;
  /** Ordering of reports about the same key: a higher revision wins, an older one is dropped. */
  revision: number;
  /** When the state began (ms). 0 when the source gives no time. */
  since: number;
  freshness: Freshness;
  actions: readonly HomeAction[];
  /** Words the owner gave (the question, the error line). Display only; never matched. */
  detail?: string;
  /** What a wait waits for, from the hub's status store: a question or a plan to approve. */
  wait?: "question" | "plan";
  /** The hub's one-tap answer for this wait, when it offered one (slice 10c). */
  answer?: HomeAnswerOffer;
  /** The hub's retry for this failure, when it verified the failed turn did nothing. */
  retry?: HomeRetryOffer;
  /** The offered brief's words (slice 10d): its headline and up to two project actions. */
  brief?: { headline: string; lines: readonly BriefActionLine[]; stale: boolean };
}

/**
 * What Home can do in place for its lead item (ADR 0067 decision 3). `ready` shows the choices;
 * any other phase is this device's command for it, which keeps the original question in view
 * until the hub settles it. Running is never shown from here, only from a real run.
 */
type HomeInline =
  | { kind: "answer"; key: string; offer: HomeAnswerOffer; phase: "ready" | HomeCommandPhase; notice?: string; chosen?: "a" | "b" }
  | { kind: "retry"; key: string; offer: HomeRetryOffer; phase: "ready" | HomeCommandPhase; notice?: string };

export interface HomeRow {
  /** `thread:<id>` for anything about a thread, else the fact's own key. */
  key: string;
  target?: HomeTarget;
  facts: HomeFact[];
  /** The most urgent fact's tier: lower is more urgent. */
  tier: number;
  since: number;
  /** False while the thread is not in the loaded list yet (late hydration). */
  hydrated: boolean;
}

export type HomeFilter = "all" | "followUp" | "reviews" | "autoRuns";

export type HomeHeadline = "busy" | "clear" | "checking";

export interface HomeProjection {
  /** "clear" only when nothing waits and every required source is current. */
  headline: HomeHeadline;
  /** The one thing Home leads with: a blocker, the oldest decision, a failure, work, a brief. */
  primary: HomeFact | null;
  /** The other urgent things, by kind, so the slot can say "1 needs you · 1 failed". */
  otherUrgent: Array<{ kind: HomeFactKind; count: number }>;
  /** Usage, health or sign-in. Survives running, waiting and failure; never blocks. */
  warning: HomeFact | null;
  /** Every row, in All's order. */
  rows: HomeRow[];
  /** Row keys per filter, in All's order. */
  filters: Record<HomeFilter, string[]>;
  /** Unique rows per filter, plus jobs the auto-run card counts but does not list. */
  counts: Record<HomeFilter, number> & { urgent: number; needsYou: number };
  /** The selected row: kept while it survives, else its nearest surviving neighbour. */
  selectedKey: string | null;
  sources: HomeSource[];
  /** Required sources that are not current: Home says "Reconnecting", not "clear". */
  checking: HomeSourceId[];
  /** Per provider usage freshness ("unavailable" for a provider with no reading). */
  providers: Array<{ agent: string; freshness: Freshness }>;
  /** The one-tap answer or retry for the lead item, or null: then Context or Inspect. */
  inline: HomeInline | null;
  /** This device's commands the hub has not settled: never dropped from view. */
  pending: HomeCommandState[];
  /**
   * Whether the day's brief may take the lead (slice 10d): nothing more urgent, no work running,
   * no typing, and every required source current. Only then may a surface claim the offer.
   */
  briefSlotFree: boolean;
}

/** Urgent first (0 to 2), then work, the brief, reviews, follow-ups and reading. */
export const HOME_TIER: Record<HomeFactKind, number> = {
  "health-blocker": 0,
  wait: 1,
  "auto-run-needs-you": 1,
  failure: 2,
  working: 3,
  "auto-run-working": 3,
  brief: 4,
  proposal: 5,
  uncommitted: 5,
  "ready-to-merge": 5,
  "usage-exhausted": 6,
  "usage-warning": 6,
  "health-warning": 6,
  "auto-run-sign-in": 6,
  "needs-reply": 6,
  stopped: 6,
  "review-update": 7,
  "unsent-draft": 7,
  "brief-inbox": 7
};

const URGENT_TIER = 2;
/** The tiers that can lead Home (blocker, decision, failure, work, brief). */
const PRIMARY_TIER = 4;

const WARNING_ORDER: readonly HomeFactKind[] = ["usage-exhausted", "health-warning", "usage-warning", "auto-run-sign-in"];

/**
 * Filters operate on facts, not on the headline. A row belongs to a filter when any of its facts
 * does. Follow up keeps the old chip's Needs reply, Stopped and Ready to merge, and adds what the
 * old Home showed above the Inbox (waits, failures, health) and reading. Reviews keeps proposals
 * and uncommitted work. Auto-runs is supervisor attention only.
 */
const FILTER_KINDS: Record<Exclude<HomeFilter, "all">, ReadonlySet<HomeFactKind>> = {
  followUp: new Set<HomeFactKind>([
    "health-blocker",
    "wait",
    "failure",
    "brief",
    "brief-inbox",
    "needs-reply",
    "stopped",
    "ready-to-merge",
    "review-update",
    "usage-exhausted",
    "usage-warning",
    "health-warning"
  ]),
  reviews: new Set<HomeFactKind>(["proposal", "uncommitted"]),
  autoRuns: new Set<HomeFactKind>(["auto-run-needs-you", "auto-run-working", "auto-run-sign-in"])
};

const BLOCKS_CLEAR: ReadonlySet<Freshness> = new Set(["loading", "stale", "offline"]);

/**
 * A newer report about a source wins; an older one that lands late is dropped. `generation` is
 * the existing request sequence, never a wall clock.
 */
export function acceptGeneration(applied: number, incoming: number): boolean {
  return incoming > applied;
}

export type FreshnessEvent =
  | { type: "ok" }
  | { type: "failed"; online: boolean }
  | { type: "offline" }
  | { type: "online" }
  /** The window came back after `idleMs` without an answer. */
  | { type: "resume"; idleMs: number };

/** A source unheard for this long is stale until its next answer. */
export const HOME_STALE_AFTER_MS = 30_000;

/**
 * How a polled source's freshness moves. Only an answer makes it current: coming back online or
 * to the window says "stale" until a fresh snapshot is in, so a reconnect never claims healthy.
 */
export function nextFreshness(prev: Freshness, event: FreshnessEvent): Freshness {
  switch (event.type) {
    case "ok":
      return "current";
    case "failed":
      if (!event.online) return "offline";
      return prev === "loading" ? "loading" : "stale";
    case "offline":
      return prev === "unavailable" ? prev : "offline";
    case "online":
      return prev === "offline" ? "stale" : prev;
    case "resume":
      return prev === "current" && event.idleMs >= HOME_STALE_AFTER_MS ? "stale" : prev;
  }
}

/** Keep one fact per key: the highest revision, the first one on a tie. */
export function dedupeFacts(facts: readonly HomeFact[]): HomeFact[] {
  const byKey = new Map<string, HomeFact>();
  for (const fact of facts) {
    const held = byKey.get(fact.key);
    if (!held || fact.revision > held.revision) byKey.set(fact.key, fact);
  }
  return [...byKey.values()];
}

function rowKeyOf(fact: HomeFact): string {
  return fact.target?.threadId ? `thread:${fact.target.threadId}` : fact.key;
}

/** Urgent work is oldest first (a waiting question ages); the rest is newest first. Ties by key. */
function compareFacts(a: HomeFact, b: HomeFact): number {
  const tier = HOME_TIER[a.kind] - HOME_TIER[b.kind];
  if (tier !== 0) return tier;
  const t = HOME_TIER[a.kind];
  const time = t <= PRIMARY_TIER ? a.since - b.since : b.since - a.since;
  return time || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

function compareRows(a: HomeRow, b: HomeRow): number {
  return compareFacts(a.facts[0]!, b.facts[0]!) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/**
 * The selection after rows change: the same key while it survives; otherwise the nearest row that
 * survives, looking forward first (the next item after resolving one), then back; null (the
 * filter's header) when none does. New rows never take the selection.
 */
export function reconcileSelection(previous: readonly string[], next: readonly string[], selected: string | null): string | null {
  if (selected === null) return null;
  const present = new Set(next);
  if (present.has(selected)) return selected;
  const at = previous.indexOf(selected);
  if (at === -1) return null;
  for (let i = at + 1; i < previous.length; i += 1) if (present.has(previous[i]!)) return previous[i]!;
  for (let i = at - 1; i >= 0; i -= 1) if (present.has(previous[i]!)) return previous[i]!;
  return null;
}

export interface ProjectInput {
  facts: readonly HomeFact[];
  sources: readonly HomeSource[];
  providers?: ReadonlyArray<{ agent: string; freshness: Freshness }>;
  /** Thread IDs whose thread is not in the loaded list yet. */
  unhydrated?: ReadonlySet<string>;
  /** Jobs the auto-run card counts but does not list ("2 more need you"). */
  unlisted?: { autoRunsNeedYou: number; autoRunsRunning: number };
  /** Luka is typing on Home: a brief does not take the lead (ADR 0067). */
  editing?: boolean;
  /** The selection and the row order it was made in, from the previous projection. */
  previous?: { keys: readonly string[]; selectedKey: string | null } | null;
  /** This device's one-tap commands (slice 10c). */
  commands?: readonly HomeCommandState[];
}

/**
 * The lead item's one-tap action. A command still out wins, so its question stays in view. Then
 * one answer, only when it is the single decision waiting: with two, Home shows the count and
 * Context. Then a verified retry. Never from a source that is not current.
 */
function inlineOf(primary: HomeFact | null, decisions: number, commands: readonly HomeCommandState[]): HomeInline | null {
  const out = commands.find((c) => c.phase === "pending" || c.phase === "unknown");
  if (out) {
    const { command, key, phase, notice } = out;
    return command.kind === "answer"
      ? { kind: "answer", key, offer: command.offer, phase, notice, chosen: command.optionId }
      : { kind: "retry", key, offer: command.offer, phase, notice };
  }
  if (!primary || primary.freshness !== "current") return null;
  const held = (key: string) => commands.find((c) => c.key === key);
  if (primary.kind === "wait" && primary.answer && decisions === 1) {
    const key = `answer:${primary.answer.threadId}:${primary.answer.messageId}`;
    const c = held(key);
    // A refusal shows the hub's current offer again, with what changed.
    const phase = c && c.phase === "accepted" ? "accepted" : "ready";
    return { kind: "answer", key, offer: primary.answer, phase, ...(c ? { notice: c.notice } : {}), ...(c?.phase === "accepted" && c.command.kind === "answer" ? { chosen: c.command.optionId } : {}) };
  }
  if (primary.kind === "failure" && primary.retry) {
    const key = `retry:${primary.retry.threadId}:${primary.retry.failedMessageId}`;
    const c = held(key);
    return { kind: "retry", key, offer: primary.retry, phase: c?.phase === "accepted" ? "accepted" : "ready", ...(c ? { notice: c.notice } : {}) };
  }
  return null;
}

export function projectHome(input: ProjectInput): HomeProjection {
  const facts = dedupeFacts(input.facts).sort(compareFacts);

  // One row per thread, one per anything else; every fact lands on exactly one row.
  const rowsByKey = new Map<string, HomeRow>();
  for (const fact of facts) {
    const key = rowKeyOf(fact);
    let row = rowsByKey.get(key);
    if (!row) {
      const threadId = fact.target?.threadId;
      const target: HomeTarget | undefined = threadId
        ? { ...(fact.target?.workspaceId ? { workspaceId: fact.target.workspaceId } : {}), threadId }
        : fact.target && { ...fact.target };
      row = {
        key,
        ...(target ? { target } : {}),
        facts: [],
        tier: HOME_TIER[fact.kind],
        since: fact.since,
        hydrated: !(threadId && input.unhydrated?.has(threadId))
      };
      rowsByKey.set(key, row);
    } else if (row.target && !row.target.workspaceId && fact.target?.workspaceId) {
      row.target.workspaceId = fact.target.workspaceId;
    }
    // Facts arrive sorted, so the first is the row's most urgent and sets its tier and time.
    row.facts.push(fact);
  }
  const rows = [...rowsByKey.values()].sort(compareRows);
  const keys = rows.map((r) => r.key);

  const filters: Record<HomeFilter, string[]> = { all: keys, followUp: [], reviews: [], autoRuns: [] };
  for (const row of rows) {
    for (const filter of ["followUp", "reviews", "autoRuns"] as const) {
      if (row.facts.some((f) => FILTER_KINDS[filter].has(f.kind))) filters[filter].push(row.key);
    }
  }

  const leads = facts.filter((f) => HOME_TIER[f.kind] <= PRIMARY_TIER && !(f.kind === "brief" && input.editing));
  const primary = leads[0] ?? null;
  const aheadOfBrief = facts.some((f) => HOME_TIER[f.kind] < HOME_TIER.brief);

  const urgent = facts.filter((f) => HOME_TIER[f.kind] <= URGENT_TIER);
  const others = new Map<HomeFactKind, number>();
  for (const f of urgent) if (f !== primary) others.set(f.kind, (others.get(f.kind) ?? 0) + 1);
  const otherUrgent = [...others].map(([kind, count]) => ({ kind, count })).sort((a, b) => HOME_TIER[a.kind] - HOME_TIER[b.kind] || (a.kind < b.kind ? -1 : 1));

  const warnings = facts.filter((f) => WARNING_ORDER.includes(f.kind));
  warnings.sort((a, b) => WARNING_ORDER.indexOf(a.kind) - WARNING_ORDER.indexOf(b.kind) || compareFacts(a, b));
  const warning = warnings[0] ?? null;

  const unlistedRunning = input.unlisted?.autoRunsRunning ?? 0;
  const unlistedNeeds = input.unlisted?.autoRunsNeedYou ?? 0;
  const counts = {
    all: keys.length + unlistedNeeds + unlistedRunning,
    followUp: filters.followUp.length,
    reviews: filters.reviews.length,
    autoRuns: filters.autoRuns.length + unlistedNeeds + unlistedRunning,
    urgent: new Set(urgent.map(rowKeyOf)).size + unlistedNeeds,
    needsYou: facts.filter((f) => f.kind === "wait").length
  };

  const checking = input.sources.filter((s) => s.required && BLOCKS_CLEAR.has(s.freshness)).map((s) => s.id);
  // Anything that could lead (a brief held back while typing included) or warn means busy.
  const unresolved = facts.some((f) => HOME_TIER[f.kind] <= PRIMARY_TIER) || warning !== null || unlistedNeeds + unlistedRunning > 0;
  const headline: HomeHeadline = unresolved ? "busy" : checking.length > 0 ? "checking" : "clear";

  const selectedKey = input.previous ? reconcileSelection(input.previous.keys, keys, input.previous.selectedKey) : null;
  const commands = input.commands ?? [];
  const decisions = facts.filter((f) => f.kind === "wait" || f.kind === "auto-run-needs-you").length + unlistedNeeds;

  return {
    headline,
    primary,
    otherUrgent,
    warning,
    rows,
    filters,
    counts,
    selectedKey,
    sources: [...input.sources],
    checking,
    providers: [...(input.providers ?? [])],
    inline: inlineOf(primary, decisions, commands),
    pending: commands.filter((c) => c.phase === "pending" || c.phase === "unknown"),
    briefSlotFree: !aheadOfBrief && !input.editing && checking.length === 0 && unlistedNeeds + unlistedRunning === 0
  };
}

/** A short, content-free summary for the DOM and QA: kinds and counts, never titles or IDs. */
export function homeStateSummary(p: HomeProjection): string {
  return [
    `headline=${p.headline}`,
    `primary=${p.primary?.kind ?? "none"}`,
    `warning=${p.warning?.kind ?? "none"}`,
    `urgent=${p.counts.urgent}`,
    `needsYou=${p.counts.needsYou}`,
    `all=${p.counts.all}`,
    `followUp=${p.counts.followUp}`,
    `reviews=${p.counts.reviews}`,
    `autoRuns=${p.counts.autoRuns}`,
    `checking=${p.checking.join("+") || "none"}`,
    `inline=${p.inline ? `${p.inline.kind}:${p.inline.phase}` : "none"}`,
    `pending=${p.pending.length}`,
    `brief=${p.rows.some((r) => r.facts.some((f) => f.kind === "brief")) ? "offered" : p.rows.some((r) => r.facts.some((f) => f.kind === "brief-inbox")) ? "inbox" : "none"}`,
    `briefSlot=${p.briefSlotFree ? "free" : "held"}`
  ].join(";");
}
