/**
 * Adapters from the app's existing state to Home facts (Calm slice 10a). Each source keeps its one
 * owner (`HOME_SOURCE_OWNERS`); this file only reads what they already hold. Nothing new is fetched.
 *
 * The morning brief is read by `useMorningOffer` (slice 10d); the old MorningBriefCard keeps its own
 * read for the old Home. Still owned by their cards, and not facts yet: the hub update (HubUpdateCard), the brain digest (BrainDigestCard), the weekly
 * tidy line (TidyWeekLine) and each project's company proposals (ProjectCards). Slice 10f moves
 * them before any card is retired, so no subscription disappears with its card.
 */
import type { ThreadStatusView, UnseenThreadUpdate } from "../api.ts";
import type {
  AccountSnapshot,
  AgentAlert,
  AutoRunGlanceNeed,
  AutoRunState,
  PendingReviewSummary,
  RunSnapshot,
  ThreadRecord,
  ThreadWorktreeSummary
} from "../types.ts";
import type { HomeOffers } from "../shared/types/homeActions.ts";
import type { MorningFeed, MorningOfferView } from "../shared/types/morningOffer.ts";
import type { OfferShown } from "./morningOffer.ts";
import type { HomeCommandState } from "./homeCommands.ts";
import { threadStateOf } from "./sidebarGroups.ts";
import { usageSignal } from "./usageWarning.ts";
import {
  projectHome,
  type Freshness,
  type HomeFact,
  type HomeProjection,
  type HomeSource,
  type HomeSourceId
} from "./homeState.ts";

/** Who loads each source today, and from where. Source ownership is explicit, not implied. */
export const HOME_SOURCE_OWNERS: Record<HomeSourceId, string> = {
  threads: "App threads ← GET /api/threads",
  activity: "App poll ← GET /api/runs/active",
  worktrees: "App workspaces ← GET /api/workspaces",
  drafts: "This device ← composerDrafts",
  autoRuns: "followAutoRuns ← GET /api/auto-runs/stream",
  health: "App telemetry ← GET /api/telemetry",
  usage: "useAccounts ← GET /api/accounts",
  brief: "useMorningOffer ← GET /api/morning-brief"
};

const REQUIRED: Record<HomeSourceId, boolean> = {
  threads: true,
  activity: true,
  worktrees: true,
  drafts: false,
  autoRuns: true,
  health: true,
  // A warning, never a gate (ADR 0066 decision 9): an old reading does not hold Home back.
  usage: false,
  brief: false
};

export interface HomeInputs {
  threads: { freshness: Freshness; list: readonly ThreadRecord[] };
  /** One poll answers all of these, so they share one freshness. */
  activity: {
    freshness: Freshness;
    statuses: ReadonlyMap<string, ThreadStatusView>;
    questions?: ReadonlyMap<string, { question: string; askedAt: string }>;
    runs: readonly RunSnapshot[];
    awaitingReply: ReadonlySet<string>;
    unseen: readonly UnseenThreadUpdate[];
    pendingReviews: readonly PendingReviewSummary[];
    /** What the hub offers Home in one tap (slice 10c). Missing: an older hub, Context only. */
    home?: HomeOffers | null;
  };
  /** Finished in the background and not opened on this device. */
  unreadDone: ReadonlySet<string>;
  drafts: Readonly<Record<string, string>>;
  worktrees: { freshness: Freshness; byThread: Readonly<Record<string, ThreadWorktreeSummary>> };
  autoRuns: { freshness: Freshness; state: AutoRunState | null };
  health: { freshness: Freshness; alerts: readonly AgentAlert[] };
  usage: { freshness: Freshness; accounts: readonly AccountSnapshot[] | null };
  /**
   * Slice 10d: the hub's brief offer and recent briefs, and the offer this surface showed. Null
   * when the watch loop is off: then there is no brief to offer, and nothing says so.
   */
  brief?: {
    freshness: Freshness;
    offer: MorningOfferView | null;
    recent: NonNullable<MorningFeed["recent"]>;
    shown: OfferShown | null;
  } | null;
  editing?: boolean;
  /** This device's one-tap commands (slice 10c). */
  commands?: readonly HomeCommandState[];
  now: number;
}

/** A wait's kind from the hub's status store, in words, for a wait with no question text. */
const WAIT_WORDS: Record<string, string> = { question: "A question is waiting for you", plan: "A plan is waiting for your approval" };

const ms = (iso: string | null | undefined): number => {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(t) ? t : 0;
};

const clean = (text: string | null | undefined): string | undefined => {
  const out = (text ?? "").replace(/\s+/g, " ").trim();
  return out || undefined;
};

/** Every fact the app's state holds, each from its own source and with its own key. */
export function collectHomeFacts(inputs: HomeInputs): {
  facts: HomeFact[];
  sources: HomeSource[];
  providers: Array<{ agent: string; freshness: Freshness }>;
  unhydrated: Set<string>;
  unlisted: { autoRunsNeedYou: number; autoRunsRunning: number };
} {
  const facts: HomeFact[] = [];
  const unhydrated = new Set<string>();
  const byId = new Map(inputs.threads.list.map((t) => [t.id, t]));
  const act = inputs.activity;

  /**
   * Whether a thread's facts belong on Home. Archived threads leave every list (ADR 0048 B4) and
   * auto-run threads belong to the supervisor (ADR 0065). A thread not loaded yet still counts:
   * its fact stays, marked unhydrated, so a late list never hides a wait.
   */
  const eligible = (threadId: string): { ok: boolean; workspaceId?: string } => {
    const thread = byId.get(threadId);
    if (!thread) {
      unhydrated.add(threadId);
      return { ok: true };
    }
    if (thread.archivedAt || thread.autoRunId) return { ok: false };
    return { ok: true, workspaceId: thread.workspaceId };
  };
  const threadTarget = (threadId: string, workspaceId?: string) => ({ ...(workspaceId ? { workspaceId } : {}), threadId });

  // The hub's one-tap offers, by thread. Only the hub decides what is safe (slice 10c).
  const answers = new Map((act.home?.answers ?? []).map((o) => [o.threadId, o]));
  const retries = new Map((act.home?.retries ?? []).map((o) => [o.threadId, o]));

  // The hub's five-state status plus live runs: waits, failures, work and finished turns.
  const running = new Map<string, RunSnapshot>();
  for (const run of act.runs) if (run.status === "running" && run.threadId) running.set(run.threadId, run);
  const statusIds = new Set<string>([...act.statuses.keys(), ...running.keys()]);
  for (const id of statusIds) {
    const state = threadStateOf(id, running, act.statuses);
    if (state === "idle") continue;
    const at = eligible(id);
    if (!at.ok) continue;
    const view = act.statuses.get(id);
    const base = { source: "activity" as const, freshness: act.freshness, target: threadTarget(id, at.workspaceId) };
    if (state === "needs-you") {
      const since = ms(view?.since);
      const question = act.questions?.get(id)?.question;
      const answer = answers.get(id);
      facts.push({
        ...base,
        key: `wait:${id}`,
        kind: "wait",
        revision: since,
        since,
        actions: answer ? ["answer-on-home", "answer-in-thread"] : ["answer-in-thread"],
        ...(view?.reason === "plan" || view?.reason === "question" ? { wait: view.reason } : {}),
        ...(answer ? { answer } : {}),
        // The status store's reason is the wait's kind, not words: never show "plan" as a title.
        ...(clean(question ?? WAIT_WORDS[view?.reason ?? ""]) ? { detail: clean(question ?? WAIT_WORDS[view?.reason ?? ""]) } : {})
      });
    } else if (state === "error") {
      const since = ms(view?.since);
      const retry = retries.get(id);
      facts.push({
        ...base,
        key: `failure:${id}`,
        kind: "failure",
        revision: since,
        since,
        // Without a verified retry the failure's own view is the only action (ADR 0065 keeps auto-run retries).
        actions: retry ? ["retry-turn", "inspect-failure"] : ["inspect-failure"],
        ...(retry ? { retry } : {}),
        ...(clean(view?.reason) ? { detail: clean(view?.reason) } : {})
      });
    } else if (state === "working") {
      // A retry does not resolve the failure it retries (F14): both stay until it ends well.
      const failed = view?.failed ?? (view?.status === "error" ? view.reason : null);
      if (view && failed !== null) {
        const since = ms(view.since);
        facts.push({ ...base, key: `failure:${id}`, kind: "failure", revision: since, since, actions: ["inspect-failure"], ...(clean(failed) ? { detail: clean(failed) } : {}) });
      }
      const run = running.get(id);
      const since = ms(run?.startedAt ?? view?.since);
      const target = run ? { ...base.target, runId: run.id } : base.target;
      facts.push({ ...base, target, key: `run:${id}`, kind: "working", revision: run?.lastSeq ?? since, since, actions: ["open-thread"] });
    } else if (state === "done-unreviewed") {
      const since = ms(view?.since);
      facts.push({ ...base, key: `update:${id}`, kind: "review-update", revision: since, since, actions: ["open-thread"] });
    }
  }

  // The older "awaiting reply" set: only what the status store does not already call a wait.
  for (const id of act.awaitingReply) {
    if (running.has(id) || act.statuses.get(id)?.status === "needs-you") continue;
    const at = eligible(id);
    if (!at.ok) continue;
    const since = ms(byId.get(id)?.updatedAt);
    facts.push({ source: "activity", freshness: act.freshness, key: `reply:${id}`, kind: "needs-reply", target: threadTarget(id, at.workspaceId), revision: since, since, actions: ["answer-in-thread"] });
  }

  // Runs that stopped or finished while Luka was elsewhere. A review update and a finished turn are
  // the same fact (`update:`), however many sources report it.
  for (const u of act.unseen) {
    const at = eligible(u.threadId);
    if (!at.ok) continue;
    const since = ms(u.finishedAt);
    const kind = u.kind === "stopped" ? "stopped" : "review-update";
    facts.push({
      source: "activity",
      freshness: act.freshness,
      key: `${kind === "stopped" ? "stopped" : "update"}:${u.threadId}`,
      kind,
      target: threadTarget(u.threadId, at.workspaceId),
      revision: since,
      since,
      actions: ["open-thread"],
      ...(clean(u.headline) ? { detail: clean(u.headline) } : {})
    });
  }
  for (const id of inputs.unreadDone) {
    if (!byId.has(id)) continue;
    const at = eligible(id);
    if (!at.ok) continue;
    const since = ms(byId.get(id)?.updatedAt);
    // A local mark is older news than the hub's own report about the same turn.
    facts.push({ source: "activity", freshness: "current", key: `update:${id}`, kind: "review-update", target: threadTarget(id, at.workspaceId), revision: -1, since, actions: ["open-thread"] });
  }

  // Each proposal keeps its own target. One about an archived thread stays, on its project.
  for (const item of act.pendingReviews) {
    const thread = item.threadId ? byId.get(item.threadId) : undefined;
    const onThread = item.threadId && (!thread || (!thread.archivedAt && !thread.autoRunId));
    if (item.threadId && !thread) unhydrated.add(item.threadId);
    const since = ms(item.createdAt);
    facts.push({
      source: "activity",
      freshness: act.freshness,
      key: `proposal:${item.id}`,
      kind: "proposal",
      target: { workspaceId: item.workspaceId, ...(onThread ? { threadId: item.threadId! } : {}), reviewId: item.id },
      revision: since,
      since,
      actions: ["review-proposals"],
      ...(clean(item.title) ? { detail: clean(item.title) } : {})
    });
  }

  // Worktrees: changes to commit, or commits to merge.
  for (const [id, wt] of Object.entries(inputs.worktrees.byThread)) {
    if (!(wt.changedCount > 0 || wt.aheadCommits > 0)) continue;
    if (!byId.has(id)) continue;
    const at = eligible(id);
    if (!at.ok) continue;
    const since = ms(byId.get(id)?.updatedAt);
    const kind = wt.changedCount > 0 ? "uncommitted" : "ready-to-merge";
    facts.push({ source: "worktrees", freshness: inputs.worktrees.freshness, key: `${kind === "uncommitted" ? "diff" : "merge"}:${id}`, kind, target: threadTarget(id, at.workspaceId), revision: since, since, actions: ["review-diff"] });
  }

  // Unsent drafts on this device, for threads that still exist.
  for (const [id, text] of Object.entries(inputs.drafts)) {
    if (!text.trim() || !byId.has(id)) continue;
    const at = eligible(id);
    if (!at.ok) continue;
    const since = ms(byId.get(id)?.updatedAt);
    facts.push({ source: "drafts", freshness: "current", key: `draft:${id}`, kind: "unsent-draft", target: threadTarget(id, at.workspaceId), revision: since, since, actions: ["resume-draft"] });
  }

  // The auto-run supervisor, in its own words and with its own IDs (ADR 0065).
  const glance = inputs.autoRuns.state?.glance;
  let unlistedNeeds = 0;
  let unlistedRunning = 0;
  if (glance) {
    const at = ms(inputs.autoRuns.state?.at);
    const fr = inputs.autoRuns.freshness;
    const needs = new Map<string, AutoRunGlanceNeed>();
    for (const n of [...glance.needsYou, ...(glance.otherNeeds ?? [])]) if (!needs.has(n.key)) needs.set(n.key, n);
    for (const n of needs.values()) {
      facts.push({
        source: "autoRuns",
        freshness: fr,
        key: `auto:${n.key}`,
        kind: "auto-run-needs-you",
        target: { ...(n.runId ? { runId: n.runId } : {}), ...(n.jobId !== undefined ? { jobId: n.jobId } : {}) },
        revision: at,
        since: at,
        actions: ["inspect-auto-run"],
        ...(clean(n.why) ? { detail: clean(n.why) } : {})
      });
    }
    // An older hub counts more than it lists: keep the count, never drop it.
    unlistedNeeds = Math.max(0, glance.needsYou.length + glance.moreNeedYou - needs.size);
    for (const r of glance.running) {
      const since = ms(r.startedAt);
      facts.push({ source: "autoRuns", freshness: fr, key: `auto-run:${r.runId}`, kind: "auto-run-working", target: { runId: r.runId }, revision: at, since, actions: ["inspect-auto-run"] });
    }
    unlistedRunning = Math.max(0, glance.moreRunning ?? 0);
    if (glance.calm?.button === "sign-in") {
      facts.push({ source: "autoRuns", freshness: fr, key: "auto:sign-in", kind: "auto-run-sign-in", revision: at, since: at, actions: ["inspect-auto-run"], ...(clean(glance.calm.title) ? { detail: clean(glance.calm.title) } : {}) });
    }
  }

  // Agent alarms: an error stops an agent from running at all; a warning is a warning.
  for (const alert of inputs.health.alerts) {
    const since = ms(alert.since);
    facts.push({
      source: "health",
      freshness: inputs.health.freshness,
      key: `alert:${alert.id}`,
      kind: alert.level === "error" ? "health-blocker" : "health-warning",
      revision: since,
      since,
      actions: ["open-health"],
      ...(clean(alert.title) ? { detail: clean(alert.title) } : {})
    });
  }

  // Usage: either window at 80% warns; out of usage is the stronger warning. Never a gate.
  const providers: Array<{ agent: string; freshness: Freshness }> = [];
  for (const snap of inputs.usage.accounts ?? []) {
    const signal = usageSignal(snap, inputs.now);
    const observed = ms(snap.quota.observedAt);
    const freshness: Freshness =
      inputs.usage.freshness !== "current" ? inputs.usage.freshness : signal?.kind === "unknown" ? "unavailable" : signal?.kind === "stale" ? "stale" : "current";
    providers.push({ agent: snap.agent, freshness });
    if (signal?.kind === "exhausted" || signal?.kind === "warn") {
      facts.push({
        source: "usage",
        freshness,
        key: `usage:${snap.agent}`,
        kind: signal.kind === "exhausted" ? "usage-exhausted" : "usage-warning",
        target: { agent: snap.agent },
        revision: observed,
        since: observed,
        actions: ["open-usage"],
        detail: `${signal.window} ${signal.pct}%`
      });
    }
  }

  // The brief: on Home only as this surface showed it; in Inbox while any recent one waits for a
  // verdict. One key per date, so the same brief is one row.
  const brief = inputs.brief;
  // A brief's time is its local date, so the newest waiting one sorts first.
  const dayOf = (date: string) => ms(`${date}T00:00:00`);
  if (brief) {
    const shown = brief.shown;
    const waiting = new Set(brief.recent.filter((r) => r.status === "pending").map((r) => r.date));
    if (brief.offer && brief.offer.status === "pending") waiting.add(brief.offer.date);
    if (shown) waiting.delete(shown.date);
    if (shown) {
      facts.push({
        source: "brief",
        freshness: shown.stale ? "stale" : brief.freshness,
        key: `brief:${shown.date}`,
        kind: "brief",
        target: { briefDate: shown.date },
        revision: brief.offer?.revision ?? 0,
        since: dayOf(shown.date),
        actions: ["open-brief", "brief-later"],
        brief: { headline: shown.headline, lines: shown.lines, stale: shown.stale }
      });
    }
    for (const date of [...waiting].sort().reverse()) {
      facts.push({ source: "brief", freshness: brief.freshness, key: `brief:${date}`, kind: "brief-inbox", target: { briefDate: date }, revision: 0, since: dayOf(date), actions: ["open-brief"] });
    }
  }

  const fresh: Record<HomeSourceId, Freshness> = {
    threads: inputs.threads.freshness,
    activity: act.freshness,
    worktrees: inputs.worktrees.freshness,
    drafts: "current",
    autoRuns: inputs.autoRuns.freshness,
    health: inputs.health.freshness,
    usage: inputs.usage.freshness,
    brief: inputs.brief ? inputs.brief.freshness : "unavailable"
  };
  const sources = (Object.keys(HOME_SOURCE_OWNERS) as HomeSourceId[]).map((id) => ({
    id,
    owner: HOME_SOURCE_OWNERS[id],
    freshness: fresh[id],
    required: REQUIRED[id] && fresh[id] !== "unavailable"
  }));

  return { facts, sources, providers, unhydrated, unlisted: { autoRunsNeedYou: unlistedNeeds, autoRunsRunning: unlistedRunning } };
}

/** The whole path: the app's state in, Home's one state out. */
export function homeState(inputs: HomeInputs, previous?: { keys: readonly string[]; selectedKey: string | null } | null): HomeProjection {
  const { facts, sources, providers, unhydrated, unlisted } = collectHomeFacts(inputs);
  return projectHome({
    facts,
    sources,
    providers,
    unhydrated,
    unlisted,
    ...(inputs.editing ? { editing: true } : {}),
    ...(previous ? { previous } : {}),
    ...(inputs.commands ? { commands: inputs.commands } : {})
  });
}
