import type { FileChangeSummary, GitStatusResult } from "../types.ts";

const DIFF_WRAP_KEY = "luka-hub.diff.wrap";
const COMMIT_TYPES = ["feat", "fix", "refactor", "docs", "test", "perf", "style", "ci", "chore"] as const;
const PLACEHOLDER_TITLES = new Set(["new thread", "untitled", "new chat"]);
const PLACEHOLDER_BRANCHES = new Set(["main", "master", "head", "chore/new-session"]);
const CONVENTIONAL_RE = /^(feat|fix|refactor|docs|test|perf|style|ci|chore)(\([^)]+\))?:\s+\S+/i;

export interface DiffFooterPlan {
  showCommit: boolean;
  showDiscard: boolean;
  showMerge: boolean;
  mergePrimary: boolean;
  canMerge: boolean;
}

export function readDiffWrapPref(isPhone: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(DIFF_WRAP_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // Private mode or SSR: fall back to viewport default.
  }
  return isPhone;
}

export function writeDiffWrapPref(wrap: boolean): void {
  try {
    window.localStorage.setItem(DIFF_WRAP_KEY, wrap ? "1" : "0");
  } catch {
    // Ignore storage failures.
  }
}

function clampMessage(text: string, max = 72): string {
  const clean = text.replace(/\s+/g, " ").trim().replace(/[.]+$/, "");
  if (clean.length <= max) return clean;
  const sliced = clean.slice(0, max - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace > 24 ? sliced.slice(0, lastSpace) : sliced).trimEnd() + "…";
}

function lowercaseLead(text: string): string {
  if (text.length >= 2 && /^[A-Z][a-z]/.test(text)) {
    return text[0].toLowerCase() + text.slice(1);
  }
  return text;
}

function branchTypeAndSlug(branch: string | null | undefined): { type: string; slug: string } | null {
  const raw = branch?.trim();
  if (!raw || PLACEHOLDER_BRANCHES.has(raw.toLowerCase())) return null;
  const slash = raw.indexOf("/");
  if (slash <= 0) return null;
  const prefix = raw.slice(0, slash).toLowerCase();
  const rest = raw.slice(slash + 1).trim();
  if (!rest) return null;
  const type = (COMMIT_TYPES as readonly string[]).includes(prefix) ? prefix : "chore";
  return { type, slug: rest };
}

/**
 * Builds a concise Conventional Commit suggestion from the thread title, branch, or changed files
 * so phone users can commit one-handed without typing from scratch.
 */
export function suggestCommitMessage(opts: {
  threadTitle?: string | null;
  branch?: string | null;
  files?: FileChangeSummary[];
}): string | null {
  const parsedBranch = branchTypeAndSlug(opts.branch);
  const type = parsedBranch?.type ?? "chore";

  const title = opts.threadTitle?.replace(/\s+/g, " ").trim();
  if (title && !PLACEHOLDER_TITLES.has(title.toLowerCase())) {
    if (CONVENTIONAL_RE.test(title)) {
      return clampMessage(title);
    }
    return clampMessage(`${type}: ${lowercaseLead(title)}`);
  }

  if (parsedBranch) {
    const words = parsedBranch.slug.replace(/[-_]+/g, " ").trim();
    if (words) {
      return clampMessage(`${parsedBranch.type}: ${words}`);
    }
  }

  const files = opts.files ?? [];
  if (files.length === 1) {
    const f = files[0];
    const name = f.path.split("/").pop() || f.path;
    const verb = f.status === "A" || f.status === "?" ? "add" : f.status === "D" ? "remove" : "update";
    return clampMessage(`${type}: ${verb} ${name}`);
  }
  if (files.length === 2) {
    const n1 = files[0].path.split("/").pop() || files[0].path;
    const n2 = files[1].path.split("/").pop() || files[1].path;
    return clampMessage(`${type}: update ${n1} and ${n2}`);
  }
  if (files.length > 2) {
    return `${type}: update ${files.length} files`;
  }
  return null;
}

/**
 * Decides which bottom actions DiffDrawer renders so clean, ready-to-merge worktrees
 * don't clutter the phone thumb zone with disabled Commit/Discard controls.
 */
export function getDiffFooterPlan(
  status: GitStatusResult | null,
  threadId: string | null | undefined,
  showingBranchDiff: boolean
): DiffFooterPlan {
  if (!status) {
    return { showCommit: false, showDiscard: false, showMerge: false, mergePrimary: false, canMerge: false };
  }
  const canWorktreeMerge = Boolean(status.isWorktree && threadId);
  if (!status.clean) {
    return {
      showCommit: true,
      showDiscard: true,
      showMerge: canWorktreeMerge,
      mergePrimary: false,
      canMerge: false
    };
  }
  const hasAhead = Boolean(showingBranchDiff || status.aheadCommits === undefined || status.aheadCommits > 0);
  const showMerge = canWorktreeMerge && hasAhead;
  return {
    showCommit: false,
    showDiscard: false,
    showMerge,
    mergePrimary: showMerge,
    canMerge: showMerge
  };
}
