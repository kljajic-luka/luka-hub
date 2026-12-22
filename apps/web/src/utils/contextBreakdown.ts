import { compareOutputPaths } from "@luka-ai-hub/core/runOutputs";
import type { AgentActivityItem, ContextBundleSource, RunOutputRecord } from "../types.ts";

/**
 * Context drill-in (ADR 0048 D5). The agent reports one number, the tokens in its window. The hub
 * knows what it injected (instructions and memory files, by size); tools and files read are
 * estimates; conversation is the rest. Segments are scaled so they add up to the meter's %.
 */

export type ContextCategory = "instructions" | "memory" | "tools" | "files" | "conversation";

export const CONTEXT_CATEGORIES: ReadonlyArray<{ id: ContextCategory; label: string }> = [
  { id: "instructions", label: "Instructions" },
  { id: "memory", label: "Memory" },
  { id: "tools", label: "Tools" },
  { id: "files", label: "Files read" },
  { id: "conversation", label: "Conversation" }
];

export interface ContextSegment {
  id: ContextCategory;
  label: string;
  tokens: number;
  /** Share of the window, in whole percent; all segments add up to the meter's %. */
  percent: number;
  /** True when the hub can't measure this category and shows an estimate (≈). */
  estimated: boolean;
}

/** About four characters per token for English prose and Markdown. */
export const CHARS_PER_TOKEN = 4;

/** Typical size of an agent's own system prompt and tool definitions, which the hub can't see. */
const TOOLS_BASELINE: Record<string, number> = {
  claude: 16_000,
  antigravity: 9_000
};
const TOOLS_BASELINE_DEFAULT = 8_000;
/** What one file read costs when the step shows no output size. */
const FILE_READ_TOKENS = 1_500;

const INSTRUCTION_KINDS = new Set<ContextBundleSource["kind"]>(["rules", "profile", "personas"]);
const MEMORY_KINDS = new Set<ContextBundleSource["kind"]>(["state", "ideas", "adrs", "decisions", "lessons"]);

export function toolsBaselineTokens(agent: string | null | undefined): number {
  return (agent && TOOLS_BASELINE[agent]) || TOOLS_BASELINE_DEFAULT;
}

/** Distinct files the thread's steps read, about 1.5K tokens each unless the step shows more. */
export function filesReadTokens(activity: ReadonlyArray<AgentActivityItem>): number {
  const seen = new Map<string, number>();
  for (const item of activity) {
    if (item.kind !== "tool" || !/^read\b/i.test(item.title)) continue;
    const key = (item.detail ?? item.title).trim();
    const shown = item.outputPreview ? Math.ceil(item.outputPreview.length / CHARS_PER_TOKEN) : 0;
    seen.set(key, Math.max(seen.get(key) ?? 0, shown, FILE_READ_TOKENS));
  }
  let total = 0;
  for (const tokens of seen.values()) total += tokens;
  return total;
}

/** Largest-remainder rounding: whole numbers that keep the exact total. */
export function apportion(values: number[], total: number): number[] {
  const sum = values.reduce((a, b) => a + b, 0);
  if (sum <= 0 || total <= 0) return values.map(() => 0);
  const exact = values.map((v) => (v / sum) * total);
  const floors = exact.map(Math.floor);
  let rest = total - floors.reduce((a, b) => a + b, 0);
  const order = exact.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (rest <= 0) break;
    floors[i]! += 1;
    rest -= 1;
  }
  return floors;
}

export function contextBreakdown(input: {
  usedTokens: number | null;
  /** The meter's whole percent (contextSummary), which the segments must add up to. */
  percent: number | null;
  sources: ReadonlyArray<ContextBundleSource>;
  agent: string | null;
  filesTokens: number;
}): ContextSegment[] {
  const used = input.usedTokens ?? 0;
  if (used <= 0 || input.percent === null) return [];
  const sumChars = (kinds: Set<ContextBundleSource["kind"]>) =>
    input.sources.filter((s) => kinds.has(s.kind)).reduce((n, s) => n + s.chars, 0);
  const wanted: Array<[ContextCategory, number, boolean]> = [
    ["instructions", Math.ceil(sumChars(INSTRUCTION_KINDS) / CHARS_PER_TOKEN), false],
    ["memory", Math.ceil(sumChars(MEMORY_KINDS) / CHARS_PER_TOKEN), false],
    ["tools", toolsBaselineTokens(input.agent), true],
    ["files", input.filesTokens, true]
  ];
  // Fill in order, never past what the agent reports; the rest is conversation.
  let left = used;
  const tokens = new Map<ContextCategory, { tokens: number; estimated: boolean }>();
  for (const [id, want, estimated] of wanted) {
    const take = Math.max(0, Math.min(left, want));
    tokens.set(id, { tokens: take, estimated });
    left -= take;
  }
  tokens.set("conversation", { tokens: left, estimated: false });
  const ordered = CONTEXT_CATEGORIES.map((c) => ({ ...c, ...tokens.get(c.id)! }));
  const percents = apportion(
    ordered.map((s) => s.tokens),
    input.percent
  );
  return ordered
    .map((s, i) => ({ id: s.id, label: s.label, tokens: s.tokens, estimated: s.estimated, percent: percents[i]! }))
    .filter((s) => s.tokens > 0);
}

export type MemoryBadge = "global" | "project" | "auto";

export interface LoadedMemoryFile {
  key: string;
  label: string;
  layer: "global" | "project";
  path: string;
  badge: MemoryBadge;
  tokens: number;
  /** A single Markdown file the hub can open and edit (folders of records are listed, not edited). */
  editable: boolean;
}

/** "Loaded now": what the hub put in the agent's prompt, largest first. */
export function loadedMemoryFiles(sources: ReadonlyArray<ContextBundleSource>): LoadedMemoryFile[] {
  return sources
    .filter((s) => s.chars > 0)
    .map((s) => ({
      key: `${s.layer}:${s.kind}:${s.path}`,
      label: s.label.replace(/^(Global|Project)\s+/i, ""),
      layer: s.layer,
      path: s.path,
      badge: s.kind === "turns" ? ("auto" as const) : s.layer,
      tokens: Math.ceil(s.chars / CHARS_PER_TOKEN),
      editable: s.kind !== "turns" && /\.(md|markdown)$/i.test(s.path)
    }))
    .sort((a, b) => b.tokens - a.tokens);
}

export interface RunGroup {
  runId: string;
  title: string;
  agent: string | null;
  at: string;
  outputs: RunOutputRecord[];
}

/** Files drill-in: outputs grouped by run, newest run first; within a run the top folder first, then folder by folder. */
export function groupOutputsByRun(
  outputs: ReadonlyArray<RunOutputRecord>,
  runTitle: (output: RunOutputRecord) => string | null
): RunGroup[] {
  const groups = new Map<string, RunGroup>();
  for (const out of outputs) {
    const group = groups.get(out.runId);
    if (group) {
      group.outputs.push(out);
      if (out.createdAt > group.at) group.at = out.createdAt;
    } else {
      groups.set(out.runId, {
        runId: out.runId,
        title: runTitle(out) ?? "",
        agent: out.agent,
        at: out.createdAt,
        outputs: [out]
      });
    }
  }
  const list = [...groups.values()];
  for (const g of list) {
    g.outputs.sort((a, b) => compareOutputPaths(a.relPath, b.relPath));
    if (!g.title) g.title = g.outputs[0]!.title;
  }
  return list.sort((a, b) => b.at.localeCompare(a.at));
}

/** The composer text "Send feedback on this" starts with. */
export function feedbackPrompt(output: Pick<RunOutputRecord, "title" | "relPath">): string {
  return `Feedback on ${output.title} (${output.relPath}): `;
}
