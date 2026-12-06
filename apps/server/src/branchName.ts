export const BRANCH_TYPES = [
  "feat",
  "fix",
  "refactor",
  "docs",
  "test",
  "perf",
  "style",
  "ci",
  "chore"
] as const;

export type BranchType = (typeof BRANCH_TYPES)[number];

const PLACEHOLDER_TITLES = new Set([
  "",
  "new thread",
  "new session",
  "quick task",
  "untitled",
  "hi",
  "hello",
  "hey"
]);

const FILLER_PHRASES = [
  /^(?:hey|hi|hello|yo|ok|okay|alright|so|well|please|pls)\b[\s,.:!-]*/i,
  /^(?:can|could|would|will)\s+you(?:\s+please)?\b[\s,:-]*/i,
  /^(?:please|pls)\b[\s,:-]*/i,
  /^(?:help\s+me(?:\s+to)?|i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to|we\s+(?:need|want|should)(?:\s+to)?|let'?s)\b[\s,:-]*/i,
  /^(?:try\s+to|go\s+ahead\s+and)\b[\s,:-]*/i
];

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "this",
  "that",
  "these",
  "those",
  "my",
  "our",
  "your",
  "its",
  "it",
  "in",
  "on",
  "at",
  "to",
  "for",
  "of",
  "with",
  "from",
  "by",
  "into",
  "onto",
  "over",
  "and",
  "or",
  "but",
  "so",
  "just",
  "really",
  "very",
  "actually",
  "basically",
  "make",
  "should",
  "would",
  "could",
  "can",
  "need",
  "want",
  "something",
  "thing",
  "stuff",
  "here",
  "there",
  "now",
  "right"
]);

const REDUNDANT_TYPE_WORDS: Record<BranchType, Set<string>> = {
  feat: new Set(["feat", "feature", "implement"]),
  fix: new Set(["fix", "fixes", "fixed", "fixing", "bugfix", "hotfix"]),
  refactor: new Set(["refactor", "refactors", "refactored", "refactoring"]),
  docs: new Set(["doc", "docs", "document", "documentation", "readme"]),
  test: new Set(["test", "tests", "testing"]),
  perf: new Set(["perf", "performance", "optimize", "optimization"]),
  style: new Set(["style", "styles", "styling", "format", "formatting"]),
  ci: new Set(["ci", "cd", "workflow", "pipeline"]),
  chore: new Set(["chore", "chores"])
};

const PROTECTED_BRANCH_NAMES = new Set([
  "main",
  "master",
  "head",
  "develop",
  "dev",
  "production",
  "prod",
  "release"
]);

/** Returns true for empty strings or generic session/thread placeholders. */
export function isPlaceholderText(text?: string | null): boolean {
  const normalized = (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/[.!?…]+$/g, "")
    .replace(/\s+/g, " ");
  return PLACEHOLDER_TITLES.has(normalized);
}

/**
 * Returns true if `branch` is an auto-generated placeholder branch (so the hub knows it
 * can upgrade it automatically when the user sends their first substantive prompt).
 */
export function isPlaceholderBranch(branch?: string | null): boolean {
  const clean = (branch ?? "").trim().toLowerCase();
  if (!clean) return true;
  if (/^chore\/(?:new-session|quick-task|new-thread)(?:-\d+)?$/.test(clean)) return true;
  if (/^hub\/(?:new-thread|quick-task|thread)(?:-[a-z0-9]+)?$/.test(clean)) return true;
  return false;
}

/**
 * Extracts a GitHub issue number (`#42`, `GH-42`) or Linear/Jira key (`RIT-18`)
 * while ignoring CSS hex colors (`#8b8cff`, `#fff`).
 */
export function extractIssuePrefix(text: string): string | null {
  const linearMatch = text.match(/\b([A-Z]{2,8}-\d{1,6})\b/);
  if (linearMatch) {
    return linearMatch[1].toLowerCase();
  }
  const ghPrefixMatch = text.match(/\bGH-(\d{1,6})\b/i);
  if (ghPrefixMatch) {
    return ghPrefixMatch[1];
  }
  const hashIssueMatch = text.match(/(?:^|[\s(])#(\d{1,5})(?![a-f0-9])/i);
  if (hashIssueMatch) {
    return hashIssueMatch[1];
  }
  return null;
}

function stripExplicitTypePrefix(text: string): { type?: BranchType; rest: string } {
  const match = text
    .trim()
    .match(/^(feat|feature|fix|bugfix|hotfix|refactor|docs|doc|test|tests|perf|style|ci|chore)(?:\([^)]+\))?:\s*(.*)$/i);
  if (!match) {
    return { rest: text };
  }
  const rawType = match[1].toLowerCase();
  const mapped: BranchType =
    rawType === "feature"
      ? "feat"
      : rawType === "bugfix" || rawType === "hotfix"
        ? "fix"
        : rawType === "doc"
          ? "docs"
          : rawType === "tests"
            ? "test"
            : (rawType as BranchType);
  return { type: mapped, rest: match[2] ?? "" };
}

/** Classifies a prompt or title into a Conventional GitHub branch type. */
export function deriveBranchType(text: string): BranchType {
  const trimmed = text.trim();
  if (!trimmed || isPlaceholderText(trimmed)) return "chore";

  const explicit = stripExplicitTypePrefix(trimmed);
  if (explicit.type) return explicit.type;

  const low = trimmed.toLowerCase();

  if (
    /\b(fix|fixes|fixed|fixing|bug|bugs|broken|crash|crashes|crashing|error|errors|failing|fails|failed|issue|regression|patch|hotfix|resolve|resolves|typo|typos)\b/.test(
      low
    )
  ) {
    return "fix";
  }
  if (
    /\b(refactor|refactoring|restructure|reorganize|clean\s*up|cleanup|simplify|extract|deduplicate|modularize|split\s+out|rename)\b/.test(
      low
    )
  ) {
    return "refactor";
  }
  if (
    /\b(docs|doc|readme|adr|changelog|documentation|guide|comment|comments|docstring|docstrings)\b/.test(
      low
    )
  ) {
    return "docs";
  }
  if (/\b(test|tests|testing|unit\s+test|e2e|vitest|jest|playwright|spec|specs|coverage)\b/.test(low)) {
    return "test";
  }
  if (
    /\b(perf|performance|optimize|optimise|optimization|faster|speed\s*up|latency|cache|caching|memoize)\b/.test(
      low
    )
  ) {
    return "perf";
  }
  if (
    /\b(ci|cd|github\s+actions|workflow|workflows|pipeline|docker|dockerfile|deploy|deployment|release)\b/.test(
      low
    )
  ) {
    return "ci";
  }
  if (/\b(chore|bump|upgrade|update\s+deps|dependencies|dependency|housekeeping|version)\b/.test(low)) {
    return "chore";
  }
  if (/\b(style|styles|styling|css|tailwind|format|formatting|lint|eslint|prettier|ui\s+polish)\b/.test(low)) {
    return "style";
  }

  return "feat";
}

function cleanConversationalOpeners(text: string): string {
  let out = text.trim();
  for (let pass = 0; pass < 4; pass += 1) {
    const before = out;
    for (const re of FILLER_PHRASES) {
      out = out.replace(re, "");
    }
    out = out.trim();
    if (out === before) break;
  }
  return out;
}

/**
 * Turns a prompt or thread title into a concise, word-boundary-clean kebab slug
 * (3–5 meaningful words, <= 42 chars).
 */
export function deriveBranchSlug(
  text: string,
  opts?: { type?: BranchType; issuePrefix?: string | null; maxWords?: number; maxLength?: number }
): string {
  const maxWords = opts?.maxWords ?? 5;
  const maxLength = opts?.maxLength ?? 42;
  const { rest } = stripExplicitTypePrefix(text);
  let cleaned = cleanConversationalOpeners(rest)
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/`+/g, " ");

  if (opts?.issuePrefix) {
    const escaped = opts.issuePrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    cleaned = cleaned
      .replace(new RegExp(`\\b${escaped}\\b`, "gi"), " ")
      .replace(new RegExp(`(?:^|[\\s(])#?${escaped}\\b`, "gi"), " ");
  }

  const rawWords = cleaned
    .toLowerCase()
    .replace(/[^a-z0-9\s/_-]+/g, " ")
    .split(/[\s/_-]+/)
    .map((w) => w.trim())
    .filter(Boolean);

  let filtered = rawWords.filter((w) => !STOPWORDS.has(w));
  if (filtered.length < 2) {
    filtered = rawWords;
  }

  if (opts?.type && filtered.length > 1) {
    const redundant = REDUNDANT_TYPE_WORDS[opts.type];
    if (redundant.has(filtered[0])) {
      filtered = filtered.slice(1);
    }
  }

  // Collapse immediate duplicate adjacent words
  const deduped: string[] = [];
  for (const w of filtered) {
    if (deduped[deduped.length - 1] !== w) {
      deduped.push(w);
    }
  }

  const chosen: string[] = [];
  let totalLen = 0;
  for (const word of deduped) {
    if (chosen.length >= maxWords) break;
    const nextLen = totalLen + (chosen.length > 0 ? 1 : 0) + word.length;
    if (nextLen > maxLength) {
      if (chosen.length === 0) {
        chosen.push(word.slice(0, maxLength));
      }
      break;
    }
    chosen.push(word);
    totalLen = nextLen;
  }

  return chosen.join("-") || "session";
}

/**
 * Derives a GitHub Conventional branch name (`<type>/<concise-slug>`) from a prompt
 * and/or thread title. Prefers substantive `prompt` over `title`.
 */
export function deriveBranchName(opts: {
  prompt?: string | null;
  title?: string | null;
  explicitType?: BranchType;
}): string {
  const promptTrim = opts.prompt?.trim() ?? "";
  const titleTrim = opts.title?.trim() ?? "";
  const source = !isPlaceholderText(promptTrim)
    ? promptTrim
    : !isPlaceholderText(titleTrim)
      ? titleTrim
      : "";

  if (!source) {
    return "chore/new-session";
  }

  const type = opts.explicitType ?? deriveBranchType(source);
  const issuePrefix = extractIssuePrefix(source);
  const slug = deriveBranchSlug(source, { type, issuePrefix });
  const combinedSlug = issuePrefix
    ? slug === "session"
      ? issuePrefix
      : `${issuePrefix}-${slug}`
    : slug;

  return `${type}/${combinedSlug}`;
}

/**
 * Validates user-supplied Git/GitHub branch names strictly before running `git branch -m`.
 */
export function validateBranchName(
  raw: string
): { ok: true; branch: string } | { ok: false; error: string } {
  const branch = raw.trim().replace(/^refs\/heads\//i, "");
  if (!branch) {
    return { ok: false, error: "Branch name cannot be empty." };
  }
  if (branch.length < 2 || branch.length > 80) {
    return { ok: false, error: "Branch name must be between 2 and 80 characters." };
  }
  if (PROTECTED_BRANCH_NAMES.has(branch.toLowerCase())) {
    return { ok: false, error: `"${branch}" is a protected branch name.` };
  }
  if (/\s/.test(branch)) {
    return { ok: false, error: "Branch name cannot contain spaces." };
  }
  if (!/^[a-z0-9][a-z0-9/_.-]*[a-z0-9]$/.test(branch)) {
    return {
      ok: false,
      error: "Use lowercase letters, numbers, '-', '_', '.', or '/' (e.g. feat/mascot-ui)."
    };
  }
  if (
    branch.includes("..") ||
    branch.includes("//") ||
    branch.includes("@{") ||
    branch.includes("--") ||
    branch.includes("/.") ||
    branch.includes("./") ||
    branch.endsWith(".lock")
  ) {
    return { ok: false, error: "Branch name contains an invalid Git ref sequence." };
  }
  const segments = branch.split("/");
  if (segments.some((seg) => !seg || seg.startsWith("-") || seg.endsWith("-") || seg.startsWith(".") || seg.endsWith("."))) {
    return { ok: false, error: "Each branch segment must start and end with a letter or digit." };
  }
  return { ok: true, branch };
}
