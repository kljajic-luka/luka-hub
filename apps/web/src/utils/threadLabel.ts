/**
 * The dock's compact thread names (ADR 0079 decision 1). Pure and deterministic: no network,
 * no model, the same title always gives the same name. The full title stays the thread's
 * name everywhere else: search, the accessible name, the title bar and the preview.
 */

export interface LabelSource {
  title: string;
  titleSource?: "prompt" | "model" | "manual" | null;
}

/** Spoken filler at the start of a prompt-made title: the request, not its subject. */
const LEADS: readonly RegExp[] = [
  /^(?:please|pls|hey|hi|ok|okay|so|um|uh)\b[,.!:\s]+/i,
  /^(?:can|could|would|will) you(?: please)?\s+/i,
  /^(?:i (?:want|need|would like) to|i'd like to|we (?:need|want) to|let's|lets|let us|help me(?: to)?)\s+/i
];

/** Product names whose first letter is small; a title made from a sentence capitalises them wrongly. */
const SMALL_FIRST: ReadonlyMap<string, string> = new Map([
  ["iphone", "iPhone"],
  ["ipad", "iPad"],
  ["ios", "iOS"],
  ["ipados", "iPadOS"],
  ["macos", "macOS"],
  ["icloud", "iCloud"],
  ["watchos", "watchOS"]
]);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function wordCount(s: string): number {
  return s.split(" ").filter(Boolean).length;
}

/**
 * One thread's compact name. Keeps identifiers (numbers, code words, case), drops a leading
 * request and trailing punctuation, and drops the project's own name when other words remain.
 * Luka's own renames are kept exactly. Falls back to the title when nothing useful is left.
 */
export function compactThreadLabel(source: LabelSource, projectName?: string): string {
  const title = source.title.replace(/\s+/g, " ").trim();
  if (!title || source.titleSource === "manual") return title;
  let s = title;
  // Only a title whose request was cut off starts mid-sentence; any other first word (npm, git,
  // a file name) is kept as it was written.
  let cut = false;
  for (let pass = 0; pass < 3; pass++) {
    const before = s;
    for (const lead of LEADS) s = s.replace(lead, "");
    if (s === before) break;
    cut = true;
  }
  s = s.replace(/[\s?!.,;:]+$/u, "");
  const project = projectName?.replace(/\s+/g, " ").trim();
  if (project && project.length >= 3) {
    const without = s
      .replace(new RegExp(`(^|[\\s(])${escape(project)}(?:'s)?(?=$|[\\s),:.])`, "i"), "$1")
      .replace(/\s+/g, " ")
      .replace(/^[\s,:·-]+|[\s,:·-]+$/g, "")
      .trim();
    if (wordCount(without) >= 2) s = without;
  }
  const [first = "", ...rest] = s.split(" ");
  const brand = SMALL_FIRST.get(first.toLowerCase());
  if (brand) s = [brand, ...rest].join(" ");
  else if (cut && /^[a-z]/.test(first) && first === first.toLowerCase()) s = first[0]!.toUpperCase() + s.slice(1);
  return s.trim() || title;
}

/**
 * Compact names for one project's threads. Two different titles that would read the same
 * keep their full titles, so the dock never shows two threads under one name.
 */
export function compactThreadLabels(threads: readonly (LabelSource & { id: string })[], projectName?: string): Map<string, string> {
  const labels = new Map<string, string>();
  const titlesByLabel = new Map<string, Set<string>>();
  for (const t of threads) {
    const label = compactThreadLabel(t, projectName);
    labels.set(t.id, label);
    const key = label.toLocaleLowerCase();
    const seen = titlesByLabel.get(key) ?? new Set<string>();
    seen.add(t.title.replace(/\s+/g, " ").trim());
    titlesByLabel.set(key, seen);
  }
  for (const t of threads) {
    const label = labels.get(t.id)!;
    if ((titlesByLabel.get(label.toLocaleLowerCase())?.size ?? 0) > 1) labels.set(t.id, t.title.replace(/\s+/g, " ").trim());
  }
  return labels;
}
