/**
 * What phone Home shows (ADR 0073 NavA, ADR 0075 F14, F16, F17, F23, F65). Pure: Home's one state
 * (`homeState.ts`) and the thread list in, four parts out:
 *
 * - `primary`: one direct action with its project, that opens the exact object (F17, F23).
 * - `running`: the work in progress, one tappable line (F65), whatever leads.
 * - `recents`: up to two unique recent threads, skipping what is already shown (F16).
 * - each row's `route`: where a tap goes, so View all and the Mac Inbox open the same place.
 *
 * The View all count is the length of the list it opens (`macInbox.ts#attentionEntries`), never a
 * second sum. Nothing here reads copy to decide anything.
 */
import type { HomeFact, HomeFactKind, HomeProjection, HomeRow } from "./homeState.ts";
import type { ThreadRecord } from "../types.ts";

/** Where a tap on an item goes: the object itself, never a page that leads to it (F23). */
export type AttentionRoute =
  | { to: "thread"; threadId: string; workspaceId?: string; focus: "answer" | "draft" | "latest" }
  | { to: "changes"; threadId: string; workspaceId?: string }
  | { to: "proposals"; workspaceId: string; threadId?: string }
  | { to: "auto-runs" }
  | { to: "brief"; date?: string }
  | { to: "health" }
  | { to: "usage"; agent?: string };

type AttentionTone = "needs" | "failed" | "review" | "brief" | "quiet";

export interface AttentionItem {
  /** The row's key in Home's state. */
  key: string;
  /** What to do: "Review plan", the question itself, "See why it failed". */
  title: string;
  /** Where: "Rhythm · Practice streaks". */
  context: string;
  tone: AttentionTone;
  route: AttentionRoute;
  /** The thread a failure belongs to: it can be dismissed explicitly (F14). */
  failure?: { threadId: string };
}

export interface PhoneHomeNames {
  project: (workspaceId: string | undefined) => string | null;
  thread: (threadId: string | undefined) => string | null;
  agent: (agentId: string | undefined) => string | null;
  /** A brief's day in words. */
  day: (date: string) => string;
}

/** The kinds that may be Home's one direct action: decisions, failures, the brief, reviews. */
const CARD_KINDS: ReadonlySet<HomeFactKind> = new Set<HomeFactKind>([
  "health-blocker",
  "wait",
  "auto-run-needs-you",
  "failure",
  "brief",
  "proposal",
  "uncommitted",
  "ready-to-merge",
  "needs-reply"
]);

const TONE: Record<HomeFactKind, AttentionTone> = {
  "health-blocker": "needs",
  wait: "needs",
  "auto-run-needs-you": "needs",
  "needs-reply": "needs",
  failure: "failed",
  working: "quiet",
  "auto-run-working": "quiet",
  brief: "brief",
  "brief-inbox": "brief",
  proposal: "review",
  uncommitted: "review",
  "ready-to-merge": "review",
  stopped: "quiet",
  "review-update": "quiet",
  "unsent-draft": "quiet",
  "usage-exhausted": "needs",
  "usage-warning": "quiet",
  "health-warning": "quiet",
  "auto-run-sign-in": "needs"
};

/** The fact a row is about: its most urgent one that is not just work in progress. */
export function leadFact(row: HomeRow): HomeFact {
  return row.facts.find((f) => f.kind !== "working" && f.kind !== "auto-run-working") ?? row.facts[0]!;
}

/** Where a tap on this fact goes. */
export function routeOf(fact: HomeFact): AttentionRoute {
  const t = fact.target ?? {};
  const thread = (focus: "answer" | "draft" | "latest"): AttentionRoute =>
    t.threadId ? { to: "thread", threadId: t.threadId, ...(t.workspaceId ? { workspaceId: t.workspaceId } : {}), focus } : { to: "health" };
  switch (fact.kind) {
    case "wait":
    case "needs-reply":
      return thread("answer");
    case "unsent-draft":
      return thread("draft");
    case "failure":
    case "working":
    case "stopped":
    case "review-update":
      return thread("latest");
    case "uncommitted":
    case "ready-to-merge":
      return t.threadId ? { to: "changes", threadId: t.threadId, ...(t.workspaceId ? { workspaceId: t.workspaceId } : {}) } : { to: "health" };
    case "proposal":
      return t.workspaceId ? { to: "proposals", workspaceId: t.workspaceId, ...(t.threadId ? { threadId: t.threadId } : {}) } : { to: "health" };
    case "auto-run-needs-you":
    case "auto-run-working":
    case "auto-run-sign-in":
      return { to: "auto-runs" };
    case "brief":
    case "brief-inbox":
      return { to: "brief", ...(t.briefDate ? { date: t.briefDate } : {}) };
    case "usage-exhausted":
    case "usage-warning":
      return { to: "usage", ...(t.agent ? { agent: t.agent } : {}) };
    case "health-blocker":
    case "health-warning":
      return { to: "health" };
  }
}

function titleOf(fact: HomeFact): string {
  switch (fact.kind) {
    case "wait":
      return fact.wait === "plan" ? "Review plan" : (fact.detail ?? "Answer the question");
    case "needs-reply":
      return "Reply";
    case "failure":
      return "See why it failed";
    case "health-blocker":
      return fact.detail ?? "An engine cannot run";
    case "auto-run-needs-you":
      return fact.detail ?? "An auto-run needs you";
    case "auto-run-sign-in":
      return fact.detail ?? "An auto-run needs a sign-in";
    case "brief":
    case "brief-inbox":
      return "Review morning plan";
    case "proposal":
      return "Review proposal";
    case "uncommitted":
      return "Review changes";
    case "ready-to-merge":
      return "Review and merge";
    case "stopped":
      return "See where it stopped";
    case "review-update":
      return "See the result";
    case "unsent-draft":
      return "Finish your draft";
    case "working":
    case "auto-run-working":
      return "Running";
    case "usage-exhausted":
      return "Out of usage";
    case "usage-warning":
      return "Usage warning";
    case "health-warning":
      return fact.detail ?? "An engine needs attention";
  }
}

function contextOf(fact: HomeFact, names: PhoneHomeNames): string {
  const t = fact.target ?? {};
  const parts: Array<string | null> = [];
  if (fact.kind === "brief" || fact.kind === "brief-inbox") parts.push(t.briefDate ? names.day(t.briefDate) : null, fact.brief?.headline ?? null);
  else if (fact.kind.startsWith("auto-run")) parts.push("Auto-runs");
  else if (fact.kind === "health-blocker" || fact.kind === "health-warning" || fact.kind.startsWith("usage")) parts.push(names.agent(t.agent));
  else {
    parts.push(names.project(t.workspaceId), names.thread(t.threadId));
    // A proposal names itself; a failure says what failed.
    if (fact.kind === "proposal" || fact.kind === "failure") parts.push(fact.detail ?? null);
  }
  return parts.filter((p): p is string => Boolean(p)).join(" · ");
}

/** One row as an item: its lead fact's action, place and route. */
function attentionItem(row: HomeRow, names: PhoneHomeNames): AttentionItem {
  const fact = leadFact(row);
  const threadId = fact.target?.threadId;
  return {
    key: row.key,
    title: titleOf(fact),
    context: contextOf(fact, names),
    tone: TONE[fact.kind],
    route: routeOf(fact),
    ...(fact.kind === "failure" && threadId ? { failure: { threadId } } : {})
  };
}

export interface RunningLine {
  threadId: string;
  workspaceId?: string;
  /** "Rhythm · Practice streaks": the elapsed time is drawn live beside it. */
  text: string;
  since: number;
}

export interface PhoneHome {
  primary: AttentionItem | null;
  running: RunningLine | null;
  recents: Array<{ thread: ThreadRecord; context: string }>;
}

/**
 * Phone Home's parts. `step` gives a running thread's real step ("Editing cache/key.ts"), when the
 * run reported one; the line never invents progress.
 */
export function phoneHome(
  p: HomeProjection | null,
  threads: readonly ThreadRecord[],
  names: PhoneHomeNames,
  step: (threadId: string) => string | null = () => null,
  now = Date.now()
): PhoneHome {
  const rows = p?.rows ?? [];
  const cardRow = rows.find((r) => CARD_KINDS.has(leadFact(r).kind) && !(leadFact(r).kind === "brief" && !leadFact(r).brief));
  const primary = cardRow ? attentionItem(cardRow, names) : null;

  // The newest work in progress, whatever leads Home.
  const work = rows
    .flatMap((r) => r.facts.filter((f) => f.kind === "working" && f.target?.threadId))
    .sort((a, b) => b.since - a.since)[0];
  const running: RunningLine | null = work?.target?.threadId
    ? {
        threadId: work.target.threadId,
        ...(work.target.workspaceId ? { workspaceId: work.target.workspaceId } : {}),
        text: [names.project(work.target.workspaceId), step(work.target.threadId) ?? names.thread(work.target.threadId)].filter(Boolean).join(" · "),
        since: work.since
      }
    : null;

  // Up to two unique recent threads, skipping the card's and the running one (F16), and every
  // thread that needs Luka: a failed or waiting thread lives in View all with its state, never
  // here as a plain row that hides it.
  const shown = new Set<string>();
  if (primary?.route.to === "thread" || primary?.route.to === "changes") shown.add(primary.route.threadId);
  if (running) shown.add(running.threadId);
  for (const row of rows)
    for (const f of row.facts) if (f.target?.threadId && TONE[f.kind] !== "quiet") shown.add(f.target.threadId);
  const recents = [...threads]
    .filter((t) => !t.archivedAt && !t.autoRunId && !shown.has(t.id))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || (a.id < b.id ? -1 : 1))
    .filter((t, i, all) => all.findIndex((o) => o.id === t.id) === i)
    .slice(0, 2)
    .map((thread) => ({ thread, context: [names.project(thread.workspaceId), ago(thread.updatedAt, now)].filter(Boolean).join(" · ") }));
  return { primary, running, recents };
}

/**
 * Whether a thread still holds a failure Luka has not settled (F14): it failed, or a retry of it is
 * running. Its failure card then offers Dismiss.
 */
export function failureHeld(s: { status: string; failed?: string | null } | undefined): boolean {
  return s?.status === "error" || Boolean(s?.failed);
}

/** "Just now", "12 min ago", "3 h ago", "Yesterday", "4 days ago", then the date. */
export function ago(iso: string, now = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts) || ts < 86_400_000) return "";
  const min = Math.max(0, Math.floor((now - ts) / 60_000));
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`;
  if (min < 48 * 60) return "Yesterday";
  if (min < 30 * 24 * 60) return `${Math.floor(min / (24 * 60))} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
