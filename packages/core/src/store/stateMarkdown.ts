import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { ParsedStateSections, SessionSummary } from "../types.js";

/**
 * Reading, bounding and generating the session state. `ops/state.mjs` and the preflight load this
 * file straight from source, without a build, so it imports nothing at runtime but Node itself.
 */

function formatBullets(items: string[]): string {
  if (items.length === 0) return "- None";
  return items.map((item) => `- ${item}`).join("\n");
}

function isPlaceholderBullet(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  return (
    normalized.length === 0 ||
    normalized === "none" ||
    normalized === "(none)" ||
    normalized === "n/a" ||
    normalized === "-"
  );
}

/**
 * Parses `STATE.md` sections (`Done`, `In flight`, `Next`, `Open questions`) and `Updated:` metadata.
 */
export function parseStateMarkdown(markdown: string): ParsedStateSections {
  const updatedMatch = markdown.match(/^Updated:\s*(.+)$/m);
  const updated = updatedMatch?.[1]?.trim() || null;

  const done: string[] = [];
  const inFlight: string[] = [];
  const next: string[] = [];
  const openQuestions: string[] = [];

  let activeSection: "done" | "inFlight" | "next" | "openQuestions" | null = null;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    const headingMatch = line.match(/^##\s+(.+)$/);
    if (headingMatch) {
      const heading = headingMatch[1].trim().toLowerCase();
      if (heading === "done") activeSection = "done";
      else if (heading === "in flight" || heading === "in-flight") activeSection = "inFlight";
      else if (heading === "next") activeSection = "next";
      else if (heading === "open questions" || heading === "open-questions") {
        activeSection = "openQuestions";
      } else {
        activeSection = null;
      }
      continue;
    }

    if (!activeSection) continue;
    const bulletMatch = line.match(/^[-*]\s+(.+)$/);
    if (!bulletMatch) continue;
    const item = bulletMatch[1].trim();
    if (isPlaceholderBullet(item)) continue;

    if (activeSection === "done") done.push(item);
    else if (activeSection === "inFlight") inFlight.push(item);
    else if (activeSection === "next") next.push(item);
    else if (activeSection === "openQuestions") openQuestions.push(item);
  }

  return { updated, done, inFlight, next, openQuestions };
}

export function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  const suffix = "\n...[truncated]";
  if (maxChars <= suffix.length) {
    return { text: text.slice(0, Math.max(0, maxChars)), truncated: true };
  }
  return {
    text: text.slice(0, Math.max(0, maxChars - suffix.length)) + suffix,
    truncated: true
  };
}

/** ADR 0042 decision 7: active `STATE.md` stays at or under ~600 tokens. */
export const STATE_MAX_CHARS = 2400;
export const STATE_DONE_KEPT = 3;
export const STATE_ITEM_MAX_CHARS = 280;
export const DEFAULT_STATE_ARCHIVE_PATH = "docs/archive/state-log.md";

function shortItem(item: string, max = STATE_ITEM_MAX_CHARS): string {
  const flat = item.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

export interface BoundedState {
  /** The active `STATE.md` text, at most `STATE_MAX_CHARS`. */
  content: string;
  /** Full Done entries to add to the archive, newest first. */
  archived: string[];
}

/**
 * Renders the active state under the cap: In flight, Next and Open questions first, then the
 * newest Done entries shortened to one line. Every Done entry, in full, goes to the archive,
 * so nothing is lost when it leaves the active file.
 */
export function boundStateSummary(summary: SessionSummary, now = new Date(), archivePath = DEFAULT_STATE_ARCHIVE_PATH): BoundedState {
  const render = (doneKept: number, itemMax: number) =>
    [
      "# State",
      "",
      `Updated: ${now.toISOString()}`,
      "",
      "## Done",
      formatBullets(summary.done.slice(0, doneKept).map((d) => shortItem(d, itemMax))),
      // A plain line, not a bullet, so reading the state back never counts it as a Done item.
      ...(summary.done.length > 0 ? ["", `Older entries and full text: \`${archivePath}\``] : []),
      "",
      "## In flight",
      formatBullets(summary.inFlight.map((d) => shortItem(d, itemMax))),
      "",
      "## Next",
      formatBullets(summary.next.map((d) => shortItem(d, itemMax))),
      "",
      "## Open questions",
      formatBullets(summary.openQuestions.map((d) => shortItem(d, itemMax))),
      ""
    ].join("\n");
  let content = render(STATE_DONE_KEPT, STATE_ITEM_MAX_CHARS);
  for (const [kept, max] of [[2, 220], [1, 180], [1, 140], [0, 120], [0, 90]] as const) {
    if (content.length <= STATE_MAX_CHARS) break;
    content = render(kept, max);
  }
  if (content.length > STATE_MAX_CHARS) content = truncateText(content, STATE_MAX_CHARS).text;
  return { content, archived: summary.done.filter((d) => d.trim()) };
}

/** Puts new archive entries at the top of the log, skipping any already there. */
export function mergeStateArchive(existing: string, entries: string[], now = new Date()): string {
  const header = "# State log\n\nDone entries that left the active `STATE.md`, newest first (ADR 0042 decision 7).\n";
  const firstSection = existing.indexOf("\n## ");
  const body = firstSection >= 0 ? existing.slice(firstSection + 1) : "";
  const fresh = entries.filter((e) => !existing.includes(e.trim()));
  if (fresh.length === 0) return existing.trim() ? existing : `${header}`;
  const block = [`## ${now.toISOString().slice(0, 10)}`, "", ...fresh.map((e) => `- ${e.trim()}`), ""].join("\n");
  return `${header}\n${block}\n${body.trim() ? `${body.trim()}\n` : ""}`;
}

export function compactStateForBundle(markdown: string, maxChars = 2200): string {
  const trimmed = markdown.trim();
  if (!trimmed || trimmed.length <= maxChars) return trimmed;
  const parsed = parseStateMarkdown(trimmed);
  const title = trimmed.match(/^#\s+.+$/m)?.[0]?.trim() || "# State";
  const parts: string[] = [title];
  if (parsed.updated) parts.push(`Updated: ${parsed.updated}`);
  if (parsed.inFlight.length > 0) {
    parts.push("## In flight", ...parsed.inFlight.slice(0, 8).map((item) => `- ${item}`));
  }
  if (parsed.next.length > 0) {
    parts.push("## Next", ...parsed.next.slice(0, 8).map((item) => `- ${item}`));
  }
  if (parsed.openQuestions.length > 0) {
    parts.push("## Open questions", ...parsed.openQuestions.slice(0, 8).map((item) => `- ${item}`));
  }
  if (parsed.done.length > 0) {
    parts.push("## Recent Done", ...parsed.done.slice(0, 3).map((item) => `- ${item}`));
  }
  const compacted = parts.join("\n");
  return compacted.length <= maxChars ? compacted : truncateText(compacted, maxChars).text;
}

// ---------------------------------------------------------------------------
// Generated state (ADR 0068). A repo whose STATE.md holds the marker below keeps one small file per
// open item, so parallel branches never edit the same lines, and the state is built when it is read.

export const STATE_GENERATED_MARKER = "<!-- state: generated from docs/state -->";
export const STATE_ITEMS_DIR = "docs/state";
export const STATE_SECTION_DIRS = { inFlight: "in-flight", next: "next", openQuestions: "questions" } as const;
export type StateItemSection = keyof typeof STATE_SECTION_DIRS;

export interface StateItem {
  section: StateItemSection;
  /** Path inside the repo, such as `docs/state/next/calm.md`. */
  file: string;
  text: string;
}

export const isGeneratedState = (stateMarkdown: string): boolean => stateMarkdown.includes(STATE_GENERATED_MARKER);

/** One item per file: its first paragraph on one line. Anything below that is detail for whoever opens it. */
export function stateItemText(markdown: string): string {
  const first = markdown.trim().split(/\r?\n\s*\r?\n/)[0] ?? "";
  return first.replace(/\s+/g, " ").replace(/^[-*#]+\s+/, "").trim();
}

/** Every open item, by section and then by file name. */
export async function readStateItems(root: string): Promise<StateItem[]> {
  const items: StateItem[] = [];
  for (const [section, sub] of Object.entries(STATE_SECTION_DIRS) as Array<[StateItemSection, string]>) {
    const dir = `${STATE_ITEMS_DIR}/${sub}`;
    const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return [];
      throw err;
    });
    for (const name of entries.filter((e) => e.isFile() && e.name.endsWith(".md")).map((e) => e.name).sort()) {
      const text = stateItemText(await fs.readFile(path.join(root, dir, name), "utf8"));
      if (text) items.push({ section, file: `${dir}/${name}`, text });
    }
  }
  return items;
}

/** The last merged pull requests, newest first. Every commit on main is one squashed pull request. */
async function mergedWork(root: string): Promise<{ done: string[]; at: Date | null }> {
  for (const ref of ["origin/main", "HEAD"]) {
    try {
      const { stdout } = await promisify(execFile)(
        "git",
        ["log", "--first-parent", `-${STATE_DONE_KEPT}`, "--format=%cI%x09%s", ref, "--"],
        { cwd: root, timeout: 5_000 }
      );
      const rows = stdout.split("\n").filter(Boolean).map((line) => line.split("\t"));
      if (rows.length === 0) continue;
      return { done: rows.map(([at, ...subject]) => `${at!.slice(0, 10)}: ${subject.join(" ")}`), at: new Date(rows[0]![0]!) };
    } catch {
      // No such ref, or not a git repo.
    }
  }
  return { done: [], at: null };
}

/**
 * The whole state, built from git and the item files, under the same cap as a written one. Done
 * gives way first: it is in git anyway, while a shortened item can lose the path to its kickoff.
 */
export async function generateState(root: string): Promise<string> {
  const [items, merged] = await Promise.all([readStateItems(root), mergedWork(root)]);
  const of = (section: StateItemSection) => items.filter((i) => i.section === section).map((i) => i.text);
  const open = { inFlight: of("inFlight"), next: of("next"), openQuestions: of("openQuestions") };
  const render = (done: string[]) =>
    boundStateSummary({ done, ...open }, merged.at ?? new Date(), `${STATE_ITEMS_DIR}/\` and \`git log origin/main`).content;
  for (let kept = merged.done.length; kept > 0; kept -= 1) {
    const content = render(merged.done.slice(0, kept));
    if (items.every((i) => content.includes(`- ${i.text}\n`))) return content;
  }
  return render([]);
}

/** True when `shown` is this item as the bounded state prints it, whole or shortened. */
export function isSameStateItem(shown: string, full: string): boolean {
  const flat = shown.replace(/\s+/g, " ").trim();
  return flat === full || (flat.endsWith("…") && full.startsWith(flat.slice(0, -1)));
}
