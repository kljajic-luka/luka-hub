import type { HomeFactKind, HomeFilter, HomeProjection, HomeRow, HomeSourceId } from "./homeState.ts";
import { leadFact, routeOf, type AttentionRoute } from "./homeAttention.ts";
import { getAgentVisual } from "./format.ts";
import type { ProjectCompany, ThreadRecord, WorkspaceWithMeta } from "../types.ts";
import type { WatchReading } from "./watchApi.ts";

export const factTitle: Record<HomeFactKind, string> = {
  "health-blocker": "Agent blocked",
  "health-warning": "Agent warning",
  wait: "Needs you",
  "auto-run-needs-you": "Auto-run needs you",
  "auto-run-working": "Auto-run working",
  "auto-run-sign-in": "Sign in required",
  failure: "Failed",
  working: "Running",
  brief: "Morning brief",
  "brief-inbox": "Morning brief",
  proposal: "Needs review",
  uncommitted: "Uncommitted",
  "ready-to-merge": "Ready to merge",
  "needs-reply": "Needs reply",
  stopped: "Stopped",
  "review-update": "Review update",
  "unsent-draft": "Unsent draft",
  "usage-exhausted": "Limit reached",
  "usage-warning": "Usage warning"
};

/**
 * Real work (Home's rows), fresh reports (an unread brief, failed checks, a ready update, waiting
 * proposals) and tools (the same pages with no news). The Mac Inbox and phone View all list work
 * and reports; tools sit behind More tools, where they stay findable (ADR 0075 F24).
 */
export type EntryGroup = "work" | "report" | "tool";

export interface Entry {
  key: string;
  title: string;
  note: string;
  group: EntryGroup;
  row?: HomeRow;
  /** Where a tap on a work row goes on the phone: the object itself (F23). */
  route?: AttentionRoute;
  /** The failed thread this row holds: it can be dismissed from the row too (F14). */
  failure?: { threadId: string };
  company?: ProjectCompany;
  date?: string;
  filters: HomeFilter[];
}

/** What makes a report fresh. Unknown is not news: a report with no reading stays a tool. */
export interface InboxNews {
  /** Failed checks or pull requests in the last watch reading. */
  ciFailures?: number;
  /** The hub has an update ready to apply. */
  updateReady?: boolean;
}

export function inboxEntries(
  state: HomeProjection,
  workspaces: WorkspaceWithMeta[],
  threads: ThreadRecord[],
  projects: ProjectCompany[],
  openedDate: string | null,
  recent: readonly string[] = [],
  news: InboxNews = {}
) {
  const entries: Entry[] = [];
  const dates = new Set<string>(recent);
  for (const row of state.rows) {
    const date = row.target?.briefDate;
    if (date) {
      dates.add(date);
      continue;
    }
    const workspace = workspaces.find((w) => w.id === row.target?.workspaceId);
    const thread = scopedThread(row, threads);
    const labels = [...new Set(row.facts.map((f) => factTitle[f.kind]))].join(" · ");
    const filters = (["followUp", "reviews", "autoRuns"] as const).filter((f) => state.filters[f].includes(row.key));
    if (row.facts.some((f) => f.kind === "ready-to-merge") && !filters.includes("reviews")) filters.push("reviews");
    // A row about an engine names the engine, not a reading ("Claude usage", not "5h 95%").
    const agent = !thread && row.target?.agent ? getAgentVisual(row.target.agent).shortName : null;
    const usage = agent && row.facts[0]?.kind.startsWith("usage");
    const failed = row.facts.find((f) => f.kind === "failure" && f.target?.threadId)?.target?.threadId;
    entries.push({
      key: row.key,
      title: thread?.title || (usage ? agent + " usage" : row.facts[0]?.detail) || labels,
      note: [workspace?.name, usage ? row.facts[0]?.detail : null, labels].filter(Boolean).join(" · "),
      group: "work",
      row,
      route: routeOf(leadFact(row)),
      ...(failed ? { failure: { threadId: failed } } : {}),
      filters
    });
  }
  const page = (key: string, title: string, note: string, group: EntryGroup, filters: HomeFilter[] = ["followUp"]) =>
    entries.push({ key, title, note, group, filters: group === "tool" ? [] : filters });
  if (openedDate) dates.add(openedDate);
  // A brief waiting for a verdict is news; the latest plan is a tool.
  for (const date of [...dates].sort().reverse())
    entries.push({ key: "brief:" + date, title: "Morning brief", date, note: date, group: "report", filters: ["followUp"] });
  for (const company of projects)
    entries.push({
      key: "company:" + company.id,
      title: company.name,
      note: company.proposals.length + " proposals · " + company.queued.length + " queued",
      group: company.proposals.length > 0 ? "work" : "tool",
      company,
      filters: company.proposals.length > 0 ? ["reviews", "followUp"] : []
    });
  const ci = news.ciFailures ?? 0;
  page("ci", "Pull requests and CI", ci ? ci + " failed" : "Watch history", ci ? "report" : "tool", ["reviews", "followUp"]);
  const extra = state.counts.autoRuns - state.filters.autoRuns.length;
  page("jobs", "Auto-runs", extra ? extra + " more · Open supervisor" : "Supervisor", extra ? "report" : "tool", ["autoRuns", "followUp"]);
  page("update", "Hub update", news.updateReady ? "Update ready" : "Version and release notes", news.updateReady ? "report" : "tool");
  if (!dates.size) page("brief", "Morning brief", "Latest plan", "tool");
  page("health", "Health", "Services and agent alerts", "tool");
  page("usage", "Usage and limits", "Accounts and recovery", "tool");
  page("digest", "Brain digest", "Review suggestions", "tool");
  page("tidy", "Weekly tidy up", "Archive or restore threads", "tool");
  return entries;
}

/** A source in words, for "Checking threads and usage…". */
const SOURCE_WORDS: Record<HomeSourceId, string> = {
  threads: "threads",
  activity: "activity",
  worktrees: "changes",
  drafts: "drafts",
  autoRuns: "auto-runs",
  health: "engines",
  usage: "usage",
  brief: "the brief"
};

/** "Checking threads and usage…", or null when every required source is current. */
export function checkingLine(state: HomeProjection): string | null {
  const words = [...new Set(state.checking.map((id) => SOURCE_WORDS[id]))];
  if (!words.length) return null;
  const list = words.length === 1 ? words[0] : words.slice(0, -1).join(", ") + " and " + words.at(-1);
  return "Checking " + list + "…";
}

/**
 * What an empty Mac Inbox or phone All work says (CU16): never "Nothing needs you." while a
 * required source is loading, stale or offline, since the list cannot know yet. `filter` names
 * the filter in view, or null for All.
 */
export function emptyLine(state: HomeProjection | null | undefined, filter: string | null): string {
  if (!state) return "Loading…";
  return checkingLine(state) ?? (filter ? "Nothing in " + filter + "." : "Nothing needs you.");
}

/** Work and fresh reports: the Mac Inbox queue and phone View all, and the count Home shows. */
export function attentionEntries(entries: readonly Entry[]) {
  return entries.filter((e) => e.group !== "tool");
}

/** Tools, findable by their names and the words people use for them (F24, ADR 0075). */
const TOOL_WORDS: Record<string, string> = {
  brief: "plan morning today",
  ci: "github checks builds pr pull requests",
  health: "status engines agents alerts",
  usage: "quota limits allowance accounts",
  jobs: "automations supervisor schedules",
  digest: "brain suggestions lessons",
  tidy: "archive restore clean",
  update: "version release upgrade install",
  brain: "notes sync pull push memory",
  search: "find palette jump command",
  drawer: "sidebar list archive",
  inspector: "context files health changes"
};
export function toolMatches(entry: Entry, query: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const hay = [entry.title, entry.note, TOOL_WORDS[entry.key] ?? ""].join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function scopedThread(row: HomeRow, threads: ThreadRecord[]) {
  const target = row.target;
  return threads.find(
    (t) => !t.archivedAt && !t.autoRunId && t.id === target?.threadId && (!target.workspaceId || t.workspaceId === target.workspaceId)
  );
}

// Never follow an arbitrary URL from a collector or turn a past observation into merge permission.
export function reviewLink({ data }: WatchReading) {
  if (!data || !/^[\w.-]+\/[\w.-]+$/.test(data.repo) || data.repo.split("/").some((p) => /^\.+$/.test(p))) return null;
  const id = data.number ?? data.runId;
  if (!id || !Number.isSafeInteger(id) || id < 1) return null;
  return "https://github.com/" + data.repo + (data.number ? "/pull/" : "/actions/runs/") + id;
}
