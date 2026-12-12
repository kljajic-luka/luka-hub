import fs from "node:fs/promises";
import path from "node:path";

/**
 * Repo killed ideas (ADR 0042 decision 7): the `rejected` rows of `docs/research/<report>/ledger.md`,
 * squeezed into one bounded bundle section so a fresh brainstorm knows what the repo already
 * turned down without reading the reports.
 */

export interface KilledIdea {
  id: string;
  recommendation: string;
  reason: string;
  /** Report folder, e.g. `2026-12-07-infra-mac-mini-local-agent`. */
  report: string;
}

export const KILLED_IDEAS_MAX_CHARS = 2000;

function cell(raw: string): string {
  return raw
    .replace(/\\([|\-_*`])/g, "$1")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

/** The first sentence of the evidence cell, which by ledger convention carries the ADR and reason. */
function shortReason(evidence: string): string {
  const first = evidence.split(/(?<=\.)\s/)[0] ?? evidence;
  return first.replace(/\.$/, "");
}

/** Parses the `rejected` rows out of one ledger's Markdown. */
export function parseRejectedRows(markdown: string, report: string): KilledIdea[] {
  const rows: KilledIdea[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    // Split on pipes that are not escaped.
    const cells = line.split(/(?<!\\)\|/).slice(1, -1);
    if (cells.length < 4) continue;
    if (cell(cells[2]).toLowerCase() !== "rejected") continue;
    const id = cell(cells[0]);
    if (!/^[A-Z]+\d+$/.test(id)) continue;
    rows.push({ id, recommendation: cell(cells[1]), reason: shortReason(cell(cells[3])), report });
  }
  return rows;
}

/** Reads every ledger under `<repo>/docs/research/`, newest report first. */
export async function readRepoKilledIdeas(repoDir: string): Promise<KilledIdea[]> {
  const root = path.join(repoDir, "docs", "research");
  let dirs: string[];
  try {
    dirs = await fs.readdir(root);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const out: KilledIdea[] = [];
  for (const dir of dirs.sort().reverse()) {
    let markdown: string;
    try {
      markdown = await fs.readFile(path.join(root, dir, "ledger.md"), "utf8");
    } catch {
      continue;
    }
    out.push(...parseRejectedRows(markdown, dir));
  }
  return out;
}

/**
 * One line per killed idea, newest report first, cut at whole lines inside `maxChars` with a
 * pointer to the rest so the agent knows the list is longer.
 */
export function formatKilledIdeas(ideas: KilledIdea[], maxChars = KILLED_IDEAS_MAX_CHARS): string {
  if (ideas.length === 0) return "";
  const header =
    "=== PROJECT KILLED IDEAS (docs/research/*/ledger.md, rejected) ===\nDon't re-propose these without new evidence; name the ID if a plan drifts back to one.";
  const lines: string[] = [];
  let used = header.length;
  let shown = 0;
  for (const idea of ideas) {
    const line = `- ${idea.id}: ${clip(idea.recommendation, 80)}. Why not: ${clip(idea.reason, 90)}`;
    const footerReserve = 80;
    if (used + 1 + line.length + footerReserve > maxChars) break;
    lines.push(line);
    used += 1 + line.length;
    shown++;
  }
  if (shown < ideas.length) {
    lines.push(`- (${ideas.length - shown} more: grep -i "| rejected |" docs/research/*/ledger.md)`);
  }
  return [header, ...lines].join("\n");
}
