import type { AgentActivityItem, MessageMetadata } from "../types.ts";
import { isPartial } from "./reviewRows.ts";

import { classifyStep, checkName, isBackgroundWait, unresolvedFailures } from "@luka-ai-hub/core/activity";
import { ciPhrase } from "@luka-ai-hub/core/ciEvidence";
export { classifyStep, type StepKind } from "@luka-ai-hub/core/activity";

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

function safeObject(detail?: string) {
  if (!detail || !/^[\w./@-]+$/.test(detail)) return "";
  return detail.split("/").slice(-2).join("/").slice(0, 64);
}

function commandLabel(item: AgentActivityItem) {
  if (!checkName(item)) return "command";
  return item.detail!.trim().match(/^(?:(?:npm|pnpm|yarn|bun) (?:run )?|npx )?(?:node --test|vite build|[\w-]+)/)?.[0] ?? "command";
}

const backgroundJobs = (jobs: number) => jobs > 1 ? `Waiting on ${jobs} background jobs` : "Waiting on a background job";

export function stepPhrase(item: AgentActivityItem): string {
  if (isBackgroundWait(item)) return backgroundJobs(1);
  const file = safeObject(item.detail);
  switch (classifyStep(item)) {
    case "read": return `Reading ${file || "files"}`;
    case "search": return item.detail?.startsWith("git ") ? "Inspecting Git" : "Searching the code";
    case "edit": return `Editing ${file || "files"}`;
    case "command": return checkName(item) ? `Running ${commandLabel(item)}` : "Running a command";
    case "web": return "Searching the web";
    case "plan": return "Updating the plan";
    default: return "Using a tool";
  }
}

/**
 * The tool of an Activity row in plain words (S08): "Edit", not `write_to_file`; "Tests", not
 * `run_command`. Engines name the same act differently, so the row names the act. The engine's
 * own name stays in the row's tooltip.
 */
export function toolName(item: AgentActivityItem): string {
  if (isBackgroundWait(item)) return "Wait";
  switch (classifyStep(item)) {
    case "read": return "Read";
    case "search": return /^(?:bash|shell|run_command|exec|terminal)/i.test(item.title.trim()) ? "Inspect" : "Search";
    case "edit": return "Edit";
    case "command": return checkName(item) ?? "Run";
    case "web": return "Web";
    case "plan": return "Plan";
    default: {
      // Engine names the classifier does not know yet (`grep_search`, `codebase_search`).
      if (/(?:^|_)(?:search|grep)(?:_|$)/i.test(item.title.trim())) return "Search";
      const words = item.title.trim().replace(/^mcp__[^_]+(?:_[^_]+)*?__/, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_\s-]+/g, " ").trim().toLowerCase();
      return words ? words[0]!.toUpperCase() + words.slice(1) : "Tool";
    }
  }
}

/** Keep recognized checks in the outcome. Command attempts stay inspectable in Activity. */
export function visibleFailures(items: AgentActivityItem[], live: boolean) {
  return items.filter(item => {
    if (checkName(item)) return !live;
    const kind = classifyStep(item);
    return kind !== "command" && kind !== "search";
  });
}

function settledPhrase(item: AgentActivityItem) {
  if (isBackgroundWait(item)) return "Checked a background job";
  if (item.status === "error") {
    if (checkName(item)) return `Tried ${commandLabel(item)}`;
    if (classifyStep(item) === "search") return "Tried a search";
    return classifyStep(item) === "command" ? "Ran a command" : failedStepLine(item);
  }
  const file = safeObject(item.detail);
  switch (classifyStep(item)) {
    case "read": return `Read ${file || "files"}`;
    case "search": return item.detail?.startsWith("git ") ? "Inspected Git" : "Searched the code";
    case "edit": return `Edited ${file || "files"}`;
    case "command": return checkName(item) ? `Ran ${commandLabel(item)}` : "Ran a command";
    case "web": return "Searched the web";
    case "plan": return "Updated the plan";
    default: return "Used a tool";
  }
}

/** A completion can update an older row in place. Never infer order from the last array slot. */
export function replyStep(meta: MessageMetadata, current: AgentActivityItem | null, plan?: string) {
  if (current && meta.ci?.toolId === current.id) {
    const { action } = ciPhrase(meta.ci!);
    return { step: action, active: true, lastAction: action };
  }
  if (!current && meta.backgroundJobs) {
    const action = backgroundJobs(meta.backgroundJobs);
    return { step: action, active: true, lastAction: action };
  }
  if (current) {
    const check = checkName(current);
    const action = stepPhrase(current);
    return { step: action, active: true, lastAction: check ? `Started ${check.toLowerCase()}` : `Started ${action[0]!.toLowerCase()}${action.slice(1)}` };
  }
  if (plan) return { step: plan, lastAction: plan };
  if (meta.lastModelEvent === "thinking") return { step: "Thinking" };
  const item = meta.lastToolId ? meta.activity?.find(a => a.id === meta.lastToolId) : meta.activity?.at(-1);
  const step = item?.id !== undefined && meta.ci?.toolId === item.id ? ciPhrase({ ...meta.ci, ended: true }).action
    : item?.kind === "tool" && item.status !== "running" ? settledPhrase(item)
    : meta.lastToolStatus === "done" ? "Used a tool" : undefined;
  if (meta.lastModelEvent === "text") return { textAt: meta.lastModelEventAt, heldStep: step, lastAction: step };
  return { step, lastAction: step };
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
    hasThinking: false, thinkingMs: null, failed: unresolvedFailures(activity), current: null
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
  return parts.join(" · ") || "Activity";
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
  const kind = classifyStep(item);
  if (kind === "command") return checkName(item) ? `${commandLabel(item)} failed` : "Command failed";
  if (kind === "read") return `Could not read ${safeObject(item.detail) || "file"}`;
  if (kind === "search") return "Search failed";
  if (kind === "edit") return `Could not edit ${safeObject(item.detail) || "file"}`;
  return "Tool failed";
}

export interface FooterFile {
  path: string;
  additions: number;
  deletions: number;
  label?: string | null;
}

/**
 * The calm reply footer's lead (ADR 0066 slice 06): who answered and for how long, as plain
 * text. "Sonnet 5.5 · 18s", "Sonnet 5.5 · Stopped after 4s", "Sonnet 5.5" under a second.
 * A failed turn never says so here: its recovery card does, once.
 */
export function calmFooterLead(opts: {
  who: string | null | undefined;
  kind: "finished" | "stopped" | "failed";
  workedMs: number | null | undefined;
}): string[] {
  const span = typeof opts.workedMs === "number" && opts.workedMs >= 1000 ? formatSpan(opts.workedMs) : null;
  const how = opts.kind === "stopped" ? (span ? `Stopped after ${span}` : "Stopped") : span;
  const parts = [opts.who?.trim() || null, how].filter((part): part is string => Boolean(part));
  return parts.length || opts.kind === "failed" ? parts : ["Finished"];
}

/** The run footer: "Worked for 4m 12s · 11:42 · 2 files +52 −11 · tests ✓". */
export function runFooterParts(opts: {
  kind: "finished" | "stopped" | "failed";
  workedMs: number | null | undefined;
  clock: string;
  files: readonly FooterFile[];
  checks?: ReadonlyArray<{ label: string; status: string }>;
}): { lead: string; clock: string; files: string | null; add: number; del: number; partial: boolean; checks: string | null; checksOk: boolean } {
  const { kind, workedMs, clock, files } = opts;
  const span = typeof workedMs === "number" && workedMs >= 1000 ? formatSpan(workedMs) : null;
  const lead = kind === "stopped"
    ? span ? `Stopped after ${span}` : "Stopped"
    : kind === "failed"
      ? span ? `Failed after ${span}` : "Failed"
      : span ? `Worked for ${span}` : "Finished";
  const add = files.reduce((n, f) => n + (f.additions || 0), 0);
  const del = files.reduce((n, f) => n + (f.deletions || 0), 0);
  const checks = opts.kind === "finished" ? opts.checks ?? [] : [];
  const checksOk = checks.length > 0 && checks.every((c) => c.status === "passed");
  const failedChecks = checks.filter((c) => c.status !== "passed");
  return {
    lead,
    clock,
    files: files.length ? plural(files.length, "file") : null,
    add,
    del,
    partial: isPartial(files),
    checks: checks.length === 0 ? null : checksOk ? `${checks.map((c) => c.label).join(", ")} ✓` : `${failedChecks.map((c) => c.label).join(", ")} failed`,
    checksOk
  };
}
