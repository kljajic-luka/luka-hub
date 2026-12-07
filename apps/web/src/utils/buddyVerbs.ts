/*
 * Composer-edge buddy words (ADR 0023).
 *
 * The buddy shows one short, whimsical verb for what the run is really doing
 * ("Rummaging…" while it reads files, "Poking the tests…" while tests run), plus the
 * elapsed time. The verb only pops up on a real change of step; this module maps a
 * run's live activity to a step kind and picks verbs from per-kind pools with a
 * no-repeat shuffle bag. Pure and deterministic with an injected random source.
 *
 * Voice: short, warm, never cringe, no emoji, no blame on errors.
 */
import type { AgentActivityItem } from "../types.ts";

export type BuddyStepKind =
  | "idle"
  | "thinking"
  | "deep-thinking"
  | "planning"
  | "reading"
  | "searching"
  | "editing"
  | "editing-ui"
  | "command"
  | "testing"
  | "typecheck"
  | "building"
  | "installing"
  | "git"
  | "web"
  | "waiting-you"
  | "waiting-grok"
  | "done"
  | "error";

export const BUDDY_STEP_KINDS: BuddyStepKind[] = [
  "idle",
  "thinking",
  "deep-thinking",
  "planning",
  "reading",
  "searching",
  "editing",
  "editing-ui",
  "command",
  "testing",
  "typecheck",
  "building",
  "installing",
  "git",
  "web",
  "waiting-you",
  "waiting-grok",
  "done",
  "error"
];

/** Verb pools. In-progress verbs carry the ellipsis; endings ("Ta-da") don't. */
export const BUDDY_VERB_POOLS: Record<BuddyStepKind, readonly string[]> = {
  idle: [],
  thinking: ["Pondering…", "Mulling…", "Noodling…", "Chewing on it…"],
  "deep-thinking": ["Deep-pondering…", "Thinking very hard…", "Mulling it over twice…"],
  planning: ["Scheming (nicely)…", "Plotting the steps…", "Making a little list…"],
  reading: ["Rummaging…", "Leafing through…", "Peeking…", "Skimming…"],
  searching: ["Sniffing around…", "Rummaging…", "Hunting…", "Following a hunch…"],
  editing: ["Tinkering…", "Whittling…", "Darning…", "Tweaking…"],
  "editing-ui": ["Nudging pixels…", "Tinkering…", "Polishing…"],
  command: ["Fiddling…", "Cranking…", "Pressing buttons…"],
  testing: ["Poking the tests…", "Crossing fingers…", "Testing the waters…"],
  typecheck: ["Squinting at types…", "Counting brackets…", "Crossing fingers…"],
  building: ["Assembling…", "Cranking the build…", "Bolting it together…"],
  installing: ["Unpacking boxes…", "Fetching parts…"],
  git: ["Tidying the desk…", "Stamping…", "Checking the ledger…"],
  web: ["Asking around…", "Wandering the web…", "Looking it up…"],
  "waiting-you": ["Waiting on you"],
  "waiting-grok": ["Waiting on Grok"],
  done: ["Ta-da", "Done", "All yours"],
  error: ["Untangling…", "Oops, looking…", "Hmm, a snag…"]
};

const UI_FILE_RE = /\.(tsx|jsx|css|scss|html|swift|svelte|vue)\b/i;
const WEB_RE = /(web_?fetch|web_?search|websearch|webfetch|read_url|browser|fetch_url|search_web)/i;
const PLAN_RE = /(todo|plan|task_boundary|notify_user|enterplanmode|exitplanmode)/i;
const EDIT_RE = /(edit|write|replace|patch|create|delete|multi_?edit|notebookedit|apply)/i;
const SEARCH_RE = /(grep|glob|search|find|ripgrep)/i;
const READ_RE = /(read|view|inspect|list|outline|\bls\b|cat|open)/i;
const COMMAND_RE = /(bash|shell|command|exec|terminal|run_)/i;
const TYPECHECK_RE = /(typecheck|\btsc\b|lint|eslint|prettier|mypy|swiftlint)/i;
const TEST_RE = /(vitest|jest|pytest|npm\s+test|pnpm\s+test|yarn\s+test|node\s+--test|cargo\s+test|swift\s+test|xcodebuild\s+test|\btest\b)/i;
const BUILD_RE = /(\bbuild\b|vite\s+build|xcodebuild|compile|cargo\s+build|make\b)/i;
const INSTALL_RE = /(npm\s+(install|ci)|pnpm\s+install|yarn\s+install|brew\s+install|pip\s+install|bun\s+install)/i;
const GIT_RE = /(^|\s|&&\s*)(git|gh)\s/i;
const WEB_CMD_RE = /\b(curl|wget)\b/i;
/** Shell writes: redirect into a file (not 2>&1 or /dev/null), heredoc, tee, sed -i. */
const SHELL_WRITE_RE = /(?:^|[^0-9&>])>>?\s*(?!&|\/dev\/null)[\w.~/-]+|\btee\s|\bsed\s+-i/i;
const SHELL_SEARCH_RE = /^\s*(grep|rg|ag|find|fd)\b/i;
const SHELL_READ_RE = /^\s*(cat|head|tail|less|bat|wc|ls|tree|sed\s+-n|nl)\b/i;

const HIGH_EFFORTS = new Set(["high", "xhigh", "max", "ultrathink"]);

/** Classifies one activity item. Returns null when nothing about it is recognisable. */
export function classifyActivityStep(item: AgentActivityItem, effort?: string): BuddyStepKind | null {
  if (item.kind === "thinking") {
    return effort && HIGH_EFFORTS.has(effort.toLowerCase()) ? "deep-thinking" : "thinking";
  }
  const title = item.title ?? "";
  const detail = item.detail ?? "";
  if (WEB_RE.test(title)) return "web";
  if (PLAN_RE.test(title)) return "planning";
  if (COMMAND_RE.test(title)) {
    if (INSTALL_RE.test(detail)) return "installing";
    if (TYPECHECK_RE.test(detail)) return "typecheck";
    if (TEST_RE.test(detail)) return "testing";
    if (BUILD_RE.test(detail)) return "building";
    if (GIT_RE.test(` ${detail}`)) return "git";
    if (WEB_CMD_RE.test(detail)) return "web";
    if (SHELL_WRITE_RE.test(detail)) return UI_FILE_RE.test(detail) ? "editing-ui" : "editing";
    if (SHELL_SEARCH_RE.test(detail)) return "searching";
    if (SHELL_READ_RE.test(detail)) return "reading";
    return "command";
  }
  if (EDIT_RE.test(title)) return UI_FILE_RE.test(detail) ? "editing-ui" : "editing";
  if (SEARCH_RE.test(title)) return "searching";
  if (READ_RE.test(title)) return "reading";
  return null;
}

export interface BuddyStepInput {
  streaming: boolean;
  activity: AgentActivityItem[];
  effort?: string;
  hasError?: boolean;
  needsAnswer?: boolean;
  isPendingGrok?: boolean;
  recentlyFinished?: boolean;
}

/** The step the buddy should name right now, from highest to lowest priority. */
export function deriveBuddyStep(input: BuddyStepInput): BuddyStepKind {
  if (input.hasError) return "error";
  if (input.needsAnswer) return "waiting-you";
  if (input.isPendingGrok) return "waiting-grok";
  if (!input.streaming) return input.recentlyFinished ? "done" : "idle";
  for (let i = input.activity.length - 1; i >= 0; i -= 1) {
    const item = input.activity[i];
    if (!item) continue;
    const kind = classifyActivityStep(item, input.effort);
    if (kind) return kind;
  }
  return input.effort && HIGH_EFFORTS.has(input.effort.toLowerCase()) ? "deep-thinking" : "thinking";
}

/** Kinds that end a run or wait on someone: always worth a pill and a polite announcement. */
export function isMomentStep(kind: BuddyStepKind): boolean {
  return kind === "done" || kind === "error" || kind === "waiting-you" || kind === "waiting-grok";
}

/**
 * Coarse group used to decide whether a change is "real": reading then searching
 * then reading again is one stretch of rummaging, not three pops.
 */
export function stepGroup(kind: BuddyStepKind): string {
  switch (kind) {
    case "reading":
    case "searching":
      return "look";
    case "thinking":
    case "deep-thinking":
    case "planning":
      return "think";
    case "editing":
    case "editing-ui":
      return "edit";
    case "testing":
    case "typecheck":
    case "building":
      return "check";
    default:
      return kind;
  }
}

export interface VerbBag {
  /** Per-kind queue of verbs still to hand out before the pool reshuffles. */
  queues: Partial<Record<BuddyStepKind, string[]>>;
  /** Last verb handed out per kind, so a reshuffle never repeats it first. */
  last: Partial<Record<BuddyStepKind, string>>;
}

export function createVerbBag(): VerbBag {
  return { queues: {}, last: {} };
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

/**
 * Picks the next verb for a kind. Every verb in a pool comes up once before any
 * repeats, and a reshuffle never starts with the verb that was just shown.
 * Returns the verb ("" for idle) and the next bag; the input bag is not changed.
 */
export function pickBuddyVerb(
  bag: VerbBag,
  kind: BuddyStepKind,
  random: () => number = Math.random
): { verb: string; bag: VerbBag } {
  const pool = BUDDY_VERB_POOLS[kind];
  if (pool.length === 0) return { verb: "", bag };
  let queue = [...(bag.queues[kind] ?? [])];
  if (queue.length === 0) {
    queue = shuffled(pool, random);
    const last = bag.last[kind];
    if (queue.length > 1 && queue[0] === last) {
      const first = queue.shift() as string;
      queue.push(first);
    }
  }
  const verb = queue.shift() as string;
  return {
    verb,
    bag: {
      queues: { ...bag.queues, [kind]: queue },
      last: { ...bag.last, [kind]: verb }
    }
  };
}

/** Plain step names for the one polite live region (phase changes, done, error). */
export const BUDDY_STEP_ANNOUNCEMENTS: Record<BuddyStepKind, string> = {
  idle: "",
  thinking: "Thinking",
  "deep-thinking": "Thinking",
  planning: "Planning",
  reading: "Reading files",
  searching: "Searching the project",
  editing: "Editing files",
  "editing-ui": "Editing files",
  command: "Running a command",
  testing: "Running the tests",
  typecheck: "Checking types",
  building: "Building",
  installing: "Installing packages",
  git: "Working with git",
  web: "Looking things up on the web",
  "waiting-you": "Waiting for your answer",
  "waiting-grok": "Waiting on Grok",
  done: "Done",
  error: "Hit a problem"
};

/** Compact elapsed time for the pill: 12s, 3m 04s. */
export function formatBuddyElapsed(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}m ${String(r).padStart(2, "0")}s`;
}
