import type { HomeFactKind, HomeFilter, HomeProjection, HomeRow } from "./homeState.ts";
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

export interface Entry {
  key: string;
  title: string;
  note: string;
  row?: HomeRow;
  company?: ProjectCompany;
  date?: string;
  filters: HomeFilter[];
}

export function inboxEntries(
  state: HomeProjection,
  workspaces: WorkspaceWithMeta[],
  threads: ThreadRecord[],
  projects: ProjectCompany[],
  openedDate: string | null,
  recent: readonly string[] = []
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
    entries.push({
      key: row.key,
      title: thread?.title || row.facts[0]?.detail || labels,
      note: [workspace?.name, labels].filter(Boolean).join(" · "),
      row,
      filters
    });
  }
  const reading = (key: string, title: string, note: string, filters: HomeFilter[] = ["followUp"]) =>
    entries.push({ key, title, note, filters });
  if (openedDate) dates.add(openedDate);
  if (!dates.size) reading("brief", "Morning brief", "Latest plan");
  for (const date of [...dates].sort().reverse())
    entries.push({ key: "brief:" + date, title: "Morning brief", date, note: date, filters: ["followUp"] });
  for (const company of projects)
    entries.push({
      key: "company:" + company.id,
      title: company.name,
      note: company.proposals.length + " proposals · " + company.queued.length + " queued",
      company,
      filters: ["reviews", "followUp"]
    });
  reading("ci", "Pull requests and CI", "Watch history", ["reviews", "followUp"]);
  reading("health", "Health", "Services and agent alerts");
  reading("usage", "Usage and limits", "Accounts and recovery");
  const extra = state.counts.autoRuns - state.filters.autoRuns.length;
  reading("jobs", "Auto-runs", extra ? extra + " more · Open supervisor" : "Supervisor", extra ? ["autoRuns", "followUp"] : []);
  reading("digest", "Brain digest", "Review suggestions");
  reading("tidy", "Weekly tidy up", "Archive or restore threads");
  reading("update", "Hub update", "Version and release notes");
  return entries;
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
