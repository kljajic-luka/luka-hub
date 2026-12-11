import type { AgentActivityItem } from "../types.ts";

/**
 * Turn anatomy (ADR 0048 C1, report 5.3): what an agent turn shows above and below its prose.
 *
 *   ▸ Thought for 12s                          (thinking, folded)
 *   ▸ Explored 8 files · Ran 3 commands         (every tool step, folded)
 *   ! Bash failed · npm test                     (a failed step, never folded)
 *   ✎ ci.yml +12 −3   ✎ src/cache.ts +40 −8     (edit chips)
 *   …prose, never folded…
 *   Worked for 4m 12s · 11:42 · 2 files +52 −11      Review changes
 *
 * Density (⌃O, remembered per thread): Summary hides the thinking and activity rows,
 * Normal folds them, Verbose opens them. Prose and errors show in every density.
 */

export type Density = "summary" | "normal" | "verbose";
export const DENSITIES: readonly Density[] = ["summary", "normal", "verbose"];
export const DEFAULT_DENSITY: Density = "normal";

export const DENSITY_LABEL: Record<Density, string> = {
  summary: "Summary",
  normal: "Normal",
  verbose: "Verbose"
};

export function nextDensity(current: Density): Density {
  return DENSITIES[(DENSITIES.indexOf(current) + 1) % DENSITIES.length]!;
}

const STORAGE_KEY = "luka-hub.density.v1";
const MAX_REMEMBERED = 200;

type Store = Pick<Storage, "getItem" | "setItem">;

function storage(): Store | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readMap(store: Store | null): Record<string, Density> {
  try {
    const raw = store?.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, Density>) : {};
  } catch {
    return {};
  }
}

/** The thread's density; Normal until Luka changes it (Luka, 2026-12-11: per thread). */
export function readDensity(threadId: string | null | undefined, store = storage()): Density {
  if (!threadId) return DEFAULT_DENSITY;
  const value = readMap(store)[threadId];
  return value && DENSITIES.includes(value) ? value : DEFAULT_DENSITY;
}

export function writeDensity(threadId: string, density: Density, store = storage()): void {
  if (!store) return;
  const map = readMap(store);
  delete map[threadId];
  if (density !== DEFAULT_DENSITY) map[threadId] = density;
  const entries = Object.entries(map);
  const kept = Object.fromEntries(entries.slice(Math.max(0, entries.length - MAX_REMEMBERED)));
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    /* storage full or blocked: density stays for this session only */
  }
}

// ---- tool classification ----

const READ_TOOL = /^(?:read|view)(?:$|[_ -](?:file|files|code|text|file_outline))/i;
const SEARCH_TOOL = /^(?:glob|grep|ls|find|search|list)(?:$|[_ -])/i;
const WEB_TOOL = /^(?:web[_ -]?(?:fetch|search)|fetch|browse)/i;
const EDIT_TOOL = /(?:^|[_ -])(?:edit|write|replace|patch|create|delete|multi_?edit|notebook_?edit|str_replace)(?:$|[_ -])|^(?:edit|write|multiedit|notebookedit|apply_patch|str_replace_based_edit_tool)/i;
const COMMAND_TOOL = /^(?:bash|shell|terminal|(?:run|execute)[_ -]command|command)$/i;
const PLAN_TOOL = /^(?:todo_?write|update_?plan|todo)$/i;
const GIT_INSPECTION = /^git\s+(?:status|diff|log|show|branch)(?:\s|$)/i;

export type StepKind = "read" | "search" | "edit" | "command" | "web" | "plan" | "other";

export function classifyStep(item: AgentActivityItem): StepKind {
  const title = item.title.trim();
  const detail = item.detail?.trim() ?? "";
  if (READ_TOOL.test(title)) return "read";
  if (SEARCH_TOOL.test(title)) return "search";
  if (PLAN_TOOL.test(title)) return "plan";
  if (COMMAND_TOOL.test(title)) {
    return GIT_INSPECTION.test(detail) && !/[;&|><`$\n]/.test(detail) ? "search" : "command";
  }
  if (WEB_TOOL.test(title)) return "web";
  if (EDIT_TOOL.test(title)) return "edit";
  return "other";
}

/**
 * The running step in user words for the waiting line (report 5.5 microcopy: plain verb +
 * object): "Reading package.json", "Running npm test", "Editing src/cache.ts".
 */
export function stepPhrase(item: AgentActivityItem): string {
  const detail = (item.detail ?? "").split("\n")[0]!.trim();
  const short = detail.length > 48 ? `${detail.slice(0, 47)}…` : detail;
  const file = detail.split(/\s+/)[0]?.split(/[\\/]/).filter(Boolean).slice(-2).join("/") ?? "";
  switch (classifyStep(item)) {
    case "read": return file ? `Reading ${file}` : "Reading files";
    case "search": return short ? `Searching ${short}` : "Searching the code";
    case "edit": return file ? `Editing ${file}` : "Editing files";
    case "command": return short ? `Running ${short}` : "Running a command";
    case "web": return "Searching the web";
    case "plan": return "Updating the plan";
    default: return short ? `${item.title} ${short}` : item.title;
  }
}

export interface ActivitySummary {
  /** Tool steps, plan updates excluded. */
  toolCount: number;
  filesRead: number;
  searches: number;
  commands: number;
  edits: number;
  web: number;
  other: number;
  hasThinking: boolean;
  /** Summed thinking time, or null when no thinking block carried a time. */
  thinkingMs: number | null;
  failed: AgentActivityItem[];
  /** The step running now (last running tool), while the turn streams. */
  current: AgentActivityItem | null;
}

export function summarizeActivity(activity: readonly AgentActivityItem[]): ActivitySummary {
  const readPaths = new Set<string>();
  let readsWithoutPath = 0;
  const s: ActivitySummary = {
    toolCount: 0, filesRead: 0, searches: 0, commands: 0, edits: 0, web: 0, other: 0,
    hasThinking: false, thinkingMs: null, failed: [], current: null
  };
  for (const item of activity) {
    if (item.kind === "thinking") {
      s.hasThinking = true;
      if (typeof item.durationMs === "number") s.thinkingMs = (s.thinkingMs ?? 0) + item.durationMs;
      continue;
    }
    const kind = classifyStep(item);
    if (kind === "plan") continue;
    s.toolCount += 1;
    if (item.status === "error") s.failed.push(item);
    if (item.status === "running") s.current = item;
    if (kind === "read") {
      const path = item.detail?.trim().split(/\s+/)[0];
      if (path) readPaths.add(path);
      else readsWithoutPath += 1;
    } else if (kind === "search") s.searches += 1;
    else if (kind === "command") s.commands += 1;
    else if (kind === "edit") s.edits += 1;
    else if (kind === "web") s.web += 1;
    else s.other += 1;
  }
  s.filesRead = readPaths.size + readsWithoutPath;
  return s;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Explored 8 files · Ran 3 commands · Edited 2 files". */
export function activityLine(s: ActivitySummary): string {
  const parts: string[] = [];
  if (s.filesRead || s.searches) {
    const what = [s.filesRead ? plural(s.filesRead, "file") : "", s.searches ? plural(s.searches, "search", "searches") : ""]
      .filter(Boolean)
      .join(", ");
    parts.push(`Explored ${what}`);
  }
  if (s.commands) parts.push(`Ran ${plural(s.commands, "command")}`);
  if (s.edits) parts.push(`Edited ${plural(s.edits, "file")}`);
  if (s.web) parts.push(`Read ${plural(s.web, "web page")}`);
  if (s.other) parts.push(`Used ${plural(s.other, "other tool")}`);
  return parts.join(" · ") || plural(s.toolCount, "step");
}

/** "4m 12s", "42s", "1h 3m". Never negative. */
export function formatSpan(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const sec = total % 60;
  if (m < 60) return sec ? `${m}m ${sec}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

/** "Thinking…" while it thinks, then "Thought for 12s" (or "Thought" with no time). */
export function thoughtLabel(s: ActivitySummary, thinkingNow: boolean): string {
  if (thinkingNow) return "Thinking…";
  if (s.thinkingMs !== null && s.thinkingMs >= 1000) return `Thought for ${formatSpan(s.thinkingMs)}`;
  return "Thought";
}

/** One line per failed step: "Bash failed · npm test". */
export function failedStepLine(item: AgentActivityItem): string {
  const detail = item.detail?.trim().split("\n")[0];
  return detail ? `${item.title} failed · ${detail}` : `${item.title} failed`;
}

export interface FooterFile {
  path: string;
  additions: number;
  deletions: number;
}

/** The run footer: "Worked for 4m 12s · 11:42 · 2 files +52 −11 · tests ✓". */
export function runFooterParts(opts: {
  kind: "finished" | "stopped" | "failed";
  workedMs: number | null | undefined;
  clock: string;
  files: readonly FooterFile[];
  checks?: ReadonlyArray<{ label: string; status: string }>;
}): { lead: string; clock: string; files: string | null; add: number; del: number; checks: string | null; checksOk: boolean } {
  const { kind, workedMs, clock, files } = opts;
  const span = typeof workedMs === "number" && workedMs >= 1000 ? formatSpan(workedMs) : null;
  const lead = kind === "stopped"
    ? span ? `Stopped after ${span}` : "Stopped"
    : kind === "failed"
      ? span ? `Failed after ${span}` : "Failed"
      : span ? `Worked for ${span}` : "Finished";
  const add = files.reduce((n, f) => n + (f.additions || 0), 0);
  const del = files.reduce((n, f) => n + (f.deletions || 0), 0);
  const checks = opts.checks ?? [];
  const checksOk = checks.length > 0 && checks.every((c) => c.status === "passed");
  const failedChecks = checks.filter((c) => c.status !== "passed");
  return {
    lead,
    clock,
    files: files.length ? plural(files.length, "file") : null,
    add,
    del,
    checks: checks.length === 0 ? null : checksOk ? `${checks.map((c) => c.label).join(", ")} ✓` : `${failedChecks.map((c) => c.label).join(", ")} failed`,
    checksOk
  };
}
