import { BRANCH_TYPES, type BranchType } from "../branchName.js";

/**
 * Autonomous improvement runs (ADR 0026). The agent only edits and commits in its own
 * worktree; it cannot push or use `gh` (the hub's agent guards). The runner applies these
 * checks before it pushes, and again before it squash-merges. They are enforced in code,
 * not only asked for in the prompt.
 */

export const AUTO_RUN_LABEL = "auto-run";
export const AUTO_RUN_MODEL = "gemini-4-hydrogen";
export const AUTO_RUN_EFFORT = "high" as const;
/** The model's name as `agy usage` lists it in a quota group, for the per-account headroom check (slice 3). */
export const AUTO_RUN_MODEL_LABEL = "Gemini 4 Hydrogen";
/**
 * Size policy (ADR 0032 decision 4, the pilot). Additions plus deletions. Production code
 * has its own, smaller budget; tests, fixtures and docs count toward the total. A renamed
 * file counts both paths as touched. Above a limit the work is held for Luka, never split.
 */
export const MAX_PRODUCTION_LINES = 300;
export const MAX_PRODUCTION_FILES = 6;
/** Every changed line, tests and fixtures included. */
export const MAX_CHANGED_LINES = 600;
/** Backstop on touched files of any kind. */
export const MAX_CHANGED_FILES = 40;

/** The limits as one object, for the board, the supervisor and the repair prompt. */
export const SIZE_LIMITS = {
  productionLines: MAX_PRODUCTION_LINES,
  productionFiles: MAX_PRODUCTION_FILES,
  lines: MAX_CHANGED_LINES,
  files: MAX_CHANGED_FILES
} as const;

export type SizeLimits = { productionLines: number; productionFiles: number; lines: number; files: number };

export type PathKind = "production" | "test" | "docs";

/**
 * A test is a file under a `test` or `tests` directory, or named `*.test.*` or `*.spec.*`
 * (fixtures under a test directory are tests). Docs are Markdown outside source folders.
 * Everything else is production, configs and scripts included.
 */
export function classifyPath(file: string): PathKind {
  const parts = file.split("/");
  const base = parts[parts.length - 1] ?? "";
  if (parts.slice(0, -1).some((d) => d === "test" || d === "tests")) return "test";
  if (/\.(?:test|spec)\.[^/]+$/.test(base)) return "test";
  if (/\.(?:md|mdx|markdown)$/i.test(base) && !parts.slice(0, -1).includes("src")) return "docs";
  return "production";
}

/** The change's size, split the way the policy counts it. */
export interface DiffSize {
  lines: number;
  files: number;
  productionLines: number;
  productionFiles: number;
  testLines: number;
  docsLines: number;
}

export function measureDiff(files: readonly ChangedFile[]): DiffSize {
  const size: DiffSize = { lines: 0, files: 0, productionLines: 0, productionFiles: 0, testLines: 0, docsLines: 0 };
  for (const f of files) {
    const n = f.additions + f.deletions;
    const kind = classifyPath(f.path);
    size.lines += n;
    size.files += 1;
    if (kind === "production") {
      size.productionLines += n;
      size.productionFiles += 1;
    } else if (kind === "test") size.testLines += n;
    else size.docsLines += n;
  }
  return size;
}

/** The reasons a change is over the size policy (empty when it fits). */
export function sizeReasons(size: DiffSize, limits: SizeLimits = SIZE_LIMITS): string[] {
  const reasons: string[] = [];
  if (size.productionLines > limits.productionLines) reasons.push(`Changes ${size.productionLines} production lines (limit ${limits.productionLines}).`);
  if (size.productionFiles > limits.productionFiles) reasons.push(`Changes ${size.productionFiles} production files (limit ${limits.productionFiles}).`);
  if (size.lines > limits.lines) reasons.push(`Changes ${size.lines} lines including tests and docs (limit ${limits.lines}).`);
  if (size.files > limits.files) reasons.push(`Changes ${size.files} files (limit ${limits.files}).`);
  return reasons;
}
/** The CI job that has to pass before a merge (`.github/workflows/ci.yml`). */
export const REQUIRED_CHECK = "verify";

/**
 * Paths an autonomous run may never change. What is next (`docs/state/`) is for Luka's sessions
 * and `STATE.md` is only a pointer to it; the rest is policy, CI, secrets and auth.
 */
const PROTECTED_PATTERNS: readonly { pattern: RegExp; why: string }[] = [
  { pattern: /^STATE\.md$|^docs\/state\//, why: "the session state is updated by Luka's sessions, not by auto-runs" },
  { pattern: /^AGENTS\.md$/, why: "repo rules" },
  { pattern: /^CLAUDE\.md$/, why: "repo rules" },
  { pattern: /^\.github\//, why: "CI and repo settings" },
  { pattern: /^docs\/adr\//, why: "decisions are Luka's" },
  { pattern: /^ops\/prompts\//, why: "the auto-run prompt itself" },
  { pattern: /^ops\/qa\//, why: "the QA verification harness" },
  { pattern: /^ops\/launchd\//, why: "launchd supervisor scripts" },
  { pattern: /^ops\/claude-statusline\.mjs$/, why: "Claude statusline bridge" },
  { pattern: /^apps\/mac\//, why: "macOS native shell requires Xcode verification" },
  { pattern: /^apps\/ios\//, why: "iOS native shell requires Xcode/device verification" },
  { pattern: /^apps\/server\/src\/autoRun\//, why: "the auto-run guardrails themselves" },
  { pattern: /^apps\/server\/src\/auth\.ts$/, why: "hub auth" },
  { pattern: /^apps\/server\/src\/(?:selfUpdate|workspaces|workspaceMap|git|index|config)\.ts$/, why: "core hub infrastructure and boundaries" },
  { pattern: /^packages\/core\/src\/adapters\//, why: "agent adapters and isolation boundaries" },
  { pattern: /(^|\/)\.env(\.|$)/, why: "env files" },
  { pattern: /(^|\/)\.hub\//, why: "hub data" },
  { pattern: /(^|\/)package-lock\.json$/, why: "dependency changes need Luka" },
  { pattern: /(^|\/)package\.json$/, why: "dependency and script changes need Luka" }
];

export function protectedReason(file: string): string | null {
  const hit = PROTECTED_PATTERNS.find((p) => p.pattern.test(file));
  return hit ? hit.why : null;
}

export interface ChangedFile {
  path: string;
  additions: number;
  deletions: number;
}

export interface GuardrailResult {
  ok: boolean;
  reasons: string[];
}

/** Checks the run's diff against `main`, before anything leaves the machine. */
export function checkDiffGuardrails(files: ChangedFile[], commits: number): GuardrailResult {
  const reasons: string[] = [];
  if (commits === 0 || files.length === 0) reasons.push("The run made no commits.");
  for (const f of files) {
    const why = protectedReason(f.path);
    if (why) reasons.push(`Touches ${f.path} (${why}).`);
  }
  reasons.push(...sizeReasons(measureDiff(files)));
  return { ok: reasons.length === 0, reasons };
}

/** `git diff --numstat` output → changed files. Binary files count as 0 lines. */
export function parseNumstat(text: string): ChangedFile[] {
  const out: ChangedFile[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m) continue;
    const additions = m[1] === "-" ? 0 : Number(m[1]);
    const deletions = m[2] === "-" ? 0 : Number(m[2]);
    // Renames come as `old => new` or `dir/{old => new}/file`; keep both paths for protected-path checks without double-counting lines.
    const raw = m[3];
    const paths = raw.includes(" => ") ? expandRename(raw) : [raw];
    paths.forEach((p, idx) => {
      const isTarget = idx === paths.length - 1;
      out.push({ path: p, additions: isTarget ? additions : 0, deletions: isTarget ? deletions : 0 });
    });
  }
  return out;
}

function expandRename(raw: string): string[] {
  const brace = raw.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
  if (brace) {
    const [, pre, from, to, post] = brace;
    return [`${pre}${from}${post}`.replace(/\/\//g, "/"), `${pre}${to}${post}`.replace(/\/\//g, "/")];
  }
  const [from, to] = raw.split(" => ");
  return [from, to];
}

/** The PR as `gh pr view --json ...` reports it. */
export interface PullRequestSnapshot {
  number: number;
  state: string;
  isDraft: boolean;
  baseRefName: string;
  headRefOid: string;
  mergeable: string;
  labels: { name: string }[];
  files: ChangedFile[];
  statusCheckRollup: {
    name?: string;
    context?: string;
    status?: string;
    conclusion?: string | null;
    state?: string;
    startedAt?: string | null;
    completedAt?: string | null;
    detailsUrl?: string;
  }[];
}

export type CheckState = "passed" | "pending" | "failed" | "missing";

/** The state of the required `verify` check on the PR's head. */
export function requiredCheckState(pr: Pick<PullRequestSnapshot, "statusCheckRollup">, name = REQUIRED_CHECK): CheckState {
  const runs = pr.statusCheckRollup.filter((c) => (c.name ?? c.context) === name);
  if (runs.length === 0) return "missing";
  if (runs.some((c) => c.status && c.status !== "COMPLETED")) return "pending";
  if (runs.some((c) => c.state === "PENDING" || c.state === "EXPECTED")) return "pending";
  const ok = (c: (typeof runs)[number]) => c.conclusion === "SUCCESS" || c.state === "SUCCESS";
  return runs.every(ok) ? "passed" : "failed";
}

/**
 * What authorizes a merge besides GitHub's side (ADR 0032). An auto-run needs a valid proof
 * receipt and a review approval, both for the PR's exact head. A revert is Luka's own
 * decision (he pressed Revert), so it needs neither. The same holds for a pull request a run
 * left for him that he merges from its page (ADR 0065, row 7): his look stands in for the
 * proof and the review, while `verify`, the size limits and the protected paths still hold.
 */
export type MergeAuthorization =
  | { kind: "revert" }
  | { kind: "luka" }
  | { kind: "auto-run"; proof: { head: string; audit?: { ok: boolean } } | null | undefined; review: { head: string } | null | undefined };

/** Final gate before `gh pr merge --squash`. Re-checks the diff on GitHub's side. */
export function checkMergeReady(pr: PullRequestSnapshot, auth: MergeAuthorization): GuardrailResult & { reviewPending?: boolean } {
  const reasons: string[] = [];
  if (pr.state !== "OPEN") reasons.push(`The PR is ${pr.state.toLowerCase()}.`);
  if (pr.isDraft) reasons.push("The PR is a draft.");
  if (pr.baseRefName !== "main") reasons.push(`The PR targets ${pr.baseRefName}, not main.`);
  if (!pr.labels.some((l) => l.name === AUTO_RUN_LABEL)) reasons.push(`The PR has no ${AUTO_RUN_LABEL} label.`);
  if (pr.mergeable !== "MERGEABLE") reasons.push(`GitHub reports the PR as ${pr.mergeable.toLowerCase()}.`);
  const check = requiredCheckState(pr);
  if (check !== "passed") reasons.push(`The ${REQUIRED_CHECK} check is ${check}.`);
  const diff = checkDiffGuardrails(pr.files, pr.files.length > 0 ? 1 : 0);
  reasons.push(...diff.reasons);
  if (auth.kind === "revert" || auth.kind === "luka") return { ok: reasons.length === 0, reasons };
  const short = (s: string) => s.slice(0, 7);
  if (!auth.proof) reasons.push("No valid proof receipt.");
  else if (auth.proof.head !== pr.headRefOid) reasons.push(`The proof receipt is for ${short(auth.proof.head)}, but the PR head is ${short(pr.headRefOid)}.`);
  else if (pr.files.some((f) => f.path.startsWith("apps/web/src/"))) {
    if (!auth.proof.audit) reasons.push("No screenshot audit on head for this web change.");
    else if (!auth.proof.audit.ok) reasons.push("The screenshot audit failed on head.");
  }
  // The review is the last, paid step: it runs only when everything else already holds.
  const reviewReasons: string[] = [];
  if (!auth.review) reviewReasons.push("No review approval.");
  else if (auth.review.head !== pr.headRefOid) reviewReasons.push(`The review approved ${short(auth.review.head)}, but the PR head is ${short(pr.headRefOid)}.`);
  return { ok: reasons.length === 0 && reviewReasons.length === 0, reasons: [...reasons, ...reviewReasons], reviewPending: reasons.length === 0 && reviewReasons.length > 0 };
}

/** What the agent writes to its result file when it changed something. */
export interface AutoRunResult {
  type: BranchType;
  slug: string;
  title: string;
  /** PR body: user problem, what changed, how it was verified, try-it path. */
  body: string;
  /** Short phone-sized receipt: what Luka will notice. */
  notice: string;
  /** What is better now, in one short line as a user would say it ("The input box shrinks back when you clear it"). */
  line?: string;
}

/** The results that change nothing (ADR 0065): each is its own ending, never one "No change". */
export const NO_CHANGE_OUTCOMES = ["already-fixed", "cant-reproduce", "protected", "decision", "too-large"] as const;
export type NoChangeOutcome = (typeof NO_CHANGE_OUTCOMES)[number];

export interface AutoRunNoChange {
  outcome: NoChangeOutcome;
  /** What the agent found: the diagnosis, what it checked, or the decision in detail. */
  body: string;
  /** One or two sentences Luka reads on his phone. */
  notice: string;
  /** `already-fixed`: the commit on main that fixed it. The runner proves it. */
  fixedBy?: string;
  /** `already-fixed`: what works now, in one short line for the lists and the job page. */
  line?: string;
  /** `protected`: the protected paths the fix has to change. */
  paths?: string[];
  /** `decision`: the one question Luka has to answer. */
  question?: string;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** How long a result line may be before it is shortened. */
export const RESULT_LINE_MAX = 70;

/** The agent's one line, on one line and short enough. */
function resultLine(raw: string): string {
  const line = raw.replace(/\s+/g, " ").trim();
  return line.length > RESULT_LINE_MAX ? `${line.slice(0, RESULT_LINE_MAX - 1).replace(/\s+\S*$/, "")}…` : line;
}

function parseNoChange(r: Record<string, unknown>, outcome: string): { noChange?: AutoRunNoChange; error?: string } {
  const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
  if (!(NO_CHANGE_OUTCOMES as readonly string[]).includes(outcome)) {
    return { error: `outcome must be "change" or one of ${NO_CHANGE_OUTCOMES.join(", ")}.` };
  }
  const body = str("body");
  const notice = str("notice");
  if (!body) return { error: "body is required: say what you found." };
  if (!notice) return { error: "notice is required." };
  const out: AutoRunNoChange = { outcome: outcome as NoChangeOutcome, body: body.slice(0, 20_000), notice: notice.slice(0, 600) };
  if (outcome === "already-fixed") {
    const fixedBy = str("fixedBy");
    if (!/^[0-9a-f]{7,40}$/i.test(fixedBy)) return { error: "fixedBy must be the commit on main that fixed it (7 to 40 hex characters)." };
    out.fixedBy = fixedBy.toLowerCase();
    const line = resultLine(str("line"));
    if (line) out.line = line;
  }
  if (outcome === "protected") {
    const paths = Array.isArray(r.paths) ? r.paths.filter((p): p is string => typeof p === "string" && p.trim().length > 0).map((p) => p.trim().replace(/^\.?\//, "")) : [];
    if (paths.length === 0 || paths.length > 12) return { error: "paths must list the protected files the fix has to change (1 to 12)." };
    const open = paths.filter((p) => !protectedReason(p));
    if (open.length === paths.length) return { error: `None of these paths is protected, so a run may change them: ${open.slice(0, 3).join(", ")}. Fix it, or use another outcome.` };
    out.paths = paths.map((p) => p.slice(0, 200));
  }
  if (outcome === "decision") {
    const question = str("question");
    if (!question) return { error: "question is required: the one decision Luka has to make." };
    out.question = question.slice(0, 400);
  }
  return { noChange: out };
}

/**
 * Reads the result file. A change gives `result`; anything that changed nothing gives
 * `noChange` with its own outcome. The old `slug: "no-change"` shape still reads: a body that
 * starts with "Needs Luka:" was a decision, anything else a "could not reproduce".
 */
export function parseRunResult(raw: unknown): { result?: AutoRunResult; noChange?: AutoRunNoChange; error?: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "The result file is not a JSON object." };
  const r = raw as Record<string, unknown>;
  const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
  const outcome = str("outcome").toLowerCase();
  if (outcome && outcome !== "change") return parseNoChange(r, outcome);
  const type = str("type");
  const slug = str("slug").toLowerCase();
  const title = str("title");
  const body = str("body");
  const notice = str("notice");
  if (!outcome && slug === "no-change") {
    const said = body || notice;
    if (!said) return { error: "body is required: say what you found." };
    const needsLuka = /^needs luka\b:?\s*/i;
    if (needsLuka.test(said)) {
      const question = said.replace(needsLuka, "").trim() || "It needs a decision from you.";
      return { noChange: { outcome: "decision", body: said.slice(0, 20_000), notice: (notice || said).slice(0, 600), question: question.slice(0, 400) } };
    }
    return { noChange: { outcome: "cant-reproduce", body: said.slice(0, 20_000), notice: (notice || said).slice(0, 600) } };
  }
  if (!(BRANCH_TYPES as readonly string[]).includes(type)) return { error: `type must be one of ${BRANCH_TYPES.join(", ")}.` };
  if (!SLUG.test(slug) || slug.length > 40) return { error: "slug must be kebab-case, at most 40 characters." };
  if (!title || title.length > 100) return { error: "title is required (at most 100 characters)." };
  if (!body) return { error: "body is required." };
  if (!notice) return { error: "notice is required." };
  const line = resultLine(str("line"));
  return {
    result: {
      type: type as BranchType,
      slug,
      title,
      body: body.slice(0, 20_000),
      notice: notice.slice(0, 600),
      ...(line ? { line } : {})
    }
  };
}

/** `<type>/auto-<slug>-a<n>-<yyyymmdd-hhmm>` (ADR 0011 types, ADR 0026 naming). */
export function autoRunBranchName(result: Pick<AutoRunResult, "type" | "slug">, lane: string, startedAt: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${startedAt.getFullYear()}${p(startedAt.getMonth() + 1)}${p(startedAt.getDate())}-${p(startedAt.getHours())}${p(startedAt.getMinutes())}`;
  return `${result.type}/auto-${result.slug}-${lane}-${stamp}`;
}

/** Classifies agy output pushback into hard account quota exhaustion vs transient rate limit. */
export function classifyPushback(output: string): "quota" | "transient" | null {
  if (/resource[_ ]exhausted|quota (?:exceeded|exhausted)|account (?:suspended|restricted|disabled)/i.test(output)) {
    return "quota";
  }
  if (/\b429\b|rate[- ]limit(?:ed)?|too many requests/i.test(output)) {
    return "transient";
  }
  return null;
}

/** agy output that means this account ran out of room or Google pushed back. */
export function isQuotaPushback(output: string): boolean {
  return classifyPushback(output) !== null;
}
