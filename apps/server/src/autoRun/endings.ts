import { CODEX_DEFAULT_MODEL } from "@luka-ai-hub/core";
import { AUTO_RUN_MODEL, AUTO_RUN_MODEL_LABEL } from "./guardrails.js";
import { laneEngine } from "./lanes.js";

/**
 * Every way a run can end (ADR 0065, the table in `docs/ideas/2026-12-13-auto-runs-glance-plan.md`).
 * The runner says what happened (`EndCause`); this module turns it into one value and one plain
 * sentence, and says what that does to the job. The web app draws `end` and never works an
 * ending out from `status` and `reasons[]`.
 */

export const END_KINDS = [
  "merged",
  "already-fixed",
  "second-opinion",
  "cant-reproduce",
  "protected",
  "decision",
  "too-large",
  "handed-over",
  "pr-open",
  "retry",
  "interrupted",
  "waiting-usage",
  "stopped",
  "closed",
  "undone",
  "tries-used",
  "dry-run",
  "superseded"
] as const;
export type AutoRunEndKind = (typeof END_KINDS)[number];

/** Where the card puts it: a fixed line, Needs you, nothing (the hub goes on by itself), or a quiet line in the day's list. */
export type EndGroup = "fixed" | "needs-you" | "again" | "quiet";
/** The one button an ending may carry. */
export type EndAction = "still-happens" | "add-detail" | "fix" | "answer" | "look" | "try-again";
/**
 * What the ending does to the job: `resolve` closes it, `needs-luka` waits for him, `release`
 * queues another try (counted), `refund` queues it without counting the try, `park` keeps it
 * out of the queue until Luka asks, `revert` tombstones it, `none` leaves it alone.
 */
export type FindingEffect = "resolve" | "needs-luka" | "release" | "refund" | "park" | "revert" | "none";

export interface EndRule {
  /** The row of the plan's table; null for an ending the table does not name. */
  row: number | null;
  group: EndGroup;
  action?: EndAction;
  finding: FindingEffect;
}

export const END_RULES: Record<AutoRunEndKind, EndRule> = {
  merged: { row: 1, group: "fixed", finding: "resolve" },
  "already-fixed": { row: 2, group: "fixed", action: "still-happens", finding: "resolve" },
  "second-opinion": { row: 3, group: "again", finding: "release" },
  "cant-reproduce": { row: 4, group: "needs-you", action: "add-detail", finding: "needs-luka" },
  protected: { row: 5, group: "needs-you", action: "fix", finding: "needs-luka" },
  decision: { row: 6, group: "needs-you", action: "answer", finding: "needs-luka" },
  // Not in the table: the fix does not fit a run's size limits. It is handled like row 5.
  "too-large": { row: null, group: "needs-you", action: "fix", finding: "needs-luka" },
  // Luka pressed Fix on one of the two above: a normal thread carries the job from there.
  "handed-over": { row: null, group: "quiet", finding: "park" },
  "pr-open": { row: 7, group: "needs-you", action: "look", finding: "needs-luka" },
  retry: { row: 9, group: "again", finding: "release" },
  interrupted: { row: 13, group: "again", finding: "refund" },
  "waiting-usage": { row: 10, group: "again", finding: "refund" },
  stopped: { row: 17, group: "quiet", action: "try-again", finding: "park" },
  // Not in the table: Luka closed the pull request on GitHub. His call, like a Stop.
  closed: { row: null, group: "quiet", finding: "park" },
  undone: { row: 18, group: "quiet", finding: "revert" },
  "tries-used": { row: 19, group: "needs-you", action: "try-again", finding: "needs-luka" },
  // Rehearsals on a scratch hub only.
  "dry-run": { row: null, group: "quiet", finding: "refund" },
  // Another run holds the job now (an expired lease). Nothing changes for the job.
  superseded: { row: null, group: "quiet", finding: "none" }
};

/** The ending as the ledger keeps it. */
export interface AutoRunEnd {
  kind: AutoRunEndKind;
  /** One plain sentence for Luka. */
  sentence: string;
  /** The longer text for the job page: the diagnosis, the question, what was checked. */
  detail?: string;
  /** The whole question, when the sentence had to cut it. */
  question?: string;
  /** "#248" or a short commit id, for "Already fixed in #248". */
  fixedBy?: string;
  /** When the job can start again (out of usage). */
  until?: string;
  /** Set when `until` is the reviewer's reset, not the builder's: the job waits for it (no seat is paused). */
  waitsFor?: "review";
  /** Why an "already fixed" claim was not proven, in the runner's words. */
  why?: string;
  /** This try in a few words ("a timeout"), for the sentence when the tries run out. */
  tried?: string;
  /** What the agent claimed, when the claim was not proven. */
  claim?: "already-fixed" | "cant-reproduce";
}

/** The ending with its rule, as every view gets it. */
export interface AutoRunEndView extends AutoRunEnd {
  group: EndGroup;
  action?: EndAction;
}

export function endView(end: AutoRunEnd): AutoRunEndView {
  const rule = END_RULES[end.kind];
  return { ...end, group: rule.group, ...(rule.action ? { action: rule.action } : {}) };
}

export const MAX_TRIES = 3;

/** Why a PR was left open (row 7). */
export type PrOpenWhy = "no-proof" | "review-blocked" | "review-missing" | "answered" | "ci" | "no-merge" | "stopped" | "github" | "result" | "repairs" | "unfinished" | "lost" | "restart" | "gate";
/** How a try broke (rows 8 and 9, and what the table does not name). */
export type BrokeHow = "result" | "crash" | "timeout" | "budget" | "checks" | "proof" | "conflict" | "setup" | "github" | "rate-limit" | "no-agent";

export type EndCause =
  | { cause: "merged"; line?: string }
  | { cause: "already-fixed"; fixedBy?: string; detail?: string }
  | { cause: "unproven"; claim: "already-fixed" | "cant-reproduce"; why?: string; detail?: string }
  // The second check of an "already fixed" claim did not happen. That says nothing about the claim.
  | { cause: "unchecked"; why: string; limited?: boolean; until?: string; detail?: string }
  | { cause: "protected"; paths?: readonly string[]; detail?: string }
  | { cause: "decision"; question?: string; detail?: string }
  | { cause: "too-large"; detail?: string }
  | { cause: "pr-open"; why: PrOpenWhy; text?: string }
  | { cause: "broke"; how: BrokeHow; text?: string }
  | { cause: "usage"; until?: string; text?: string }
  | { cause: "restart" }
  | { cause: "stopped" }
  | { cause: "closed" }
  | { cause: "undone" }
  | { cause: "dry-run" }
  | { cause: "superseded" };

/** An earlier try on the same job, since Luka last added or re-queued it. */
export interface EarlierTry {
  /** "Claude", "Gemini", "Codex". */
  agent: string;
  end: AutoRunEnd;
}

export interface EndFacts {
  /** Who ran this try: "Claude", "Gemini", "Codex". */
  agent: string;
  /** Counted tries so far, this one included. */
  tries: number;
  earlier: readonly EarlierTry[];
  maxTries?: number;
}

const clip = (text: string, max: number): string => {
  const s = text.replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const room = s.slice(0, max - 1);
  const cut = room.lastIndexOf(" ");
  return `${(cut > max * 0.5 ? room.slice(0, cut) : room).replace(/[\s,;:.(-]+$/u, "")}…`;
};

const sentenceCase = (s: string) => (s ? `${s.charAt(0).toUpperCase()}${s.slice(1)}` : s);

/** Protected places in plain words, most specific first. */
const PLACES: readonly { pattern: RegExp; place: string }[] = [
  { pattern: /^apps\/server\/src\/autoRun\//, place: "the auto-runner itself" },
  { pattern: /^ops\/prompts\//, place: "the auto-runner's own instructions" },
  { pattern: /^ops\/qa\//, place: "the QA kit" },
  { pattern: /^\.github\//, place: "the checks on GitHub" },
  { pattern: /^docs\/adr\//, place: "a decision record" },
  { pattern: /^(?:STATE|AGENTS|CLAUDE)\.md$/, place: "the project's rules" },
  { pattern: /^apps\/mac\//, place: "the Mac app" },
  { pattern: /^apps\/ios\//, place: "the iPhone app" },
  { pattern: /^apps\/server\/src\/auth\.ts$/, place: "the sign-in code" },
  { pattern: /^packages\/core\/src\/adapters\//, place: "the agent adapters" },
  { pattern: /(^|\/)package(?:-lock)?\.json$/, place: "the dependencies" },
  { pattern: /(^|\/)\.env(\.|$)|(^|\/)\.hub\//, place: "the hub's own data" },
  { pattern: /^ops\/|^apps\/server\/src\/(?:selfUpdate|workspaces|workspaceMap|git|index|config)\.ts$/, place: "the hub's core" }
];

/** "the auto-runner itself" for a list of protected paths; a generic phrase when none is known. */
export function protectedPlace(paths: readonly string[] | undefined): string {
  for (const p of paths ?? []) {
    const hit = PLACES.find((x) => x.pattern.test(p.replace(/^\.?\//, "")));
    if (hit) return hit.place;
  }
  return "a protected part of the hub";
}

const BROKE: Record<BrokeHow, { sentence: string; tried: string }> = {
  result: { sentence: "The agent left no usable result.", tried: "a broken result file" },
  crash: { sentence: "The agent stopped with an error.", tried: "a crash" },
  timeout: { sentence: "The agent ran out of time.", tried: "a timeout" },
  budget: { sentence: "The job needed more than one run may use.", tried: "running out of room" },
  checks: { sentence: "The checks stayed red.", tried: "red checks" },
  proof: { sentence: "Its test did not hold.", tried: "a test that did not hold" },
  conflict: { sentence: "It clashed with another change.", tried: "a clash with another change" },
  setup: { sentence: "The run could not be set up.", tried: "a failed setup" },
  github: { sentence: "GitHub did not answer.", tried: "GitHub not answering" },
  "rate-limit": { sentence: "The agent was told to slow down.", tried: "a rate limit" },
  "no-agent": { sentence: "The agent was not available.", tried: "a missing agent" }
};

const PR_OPEN: Record<PrOpenWhy, string> = {
  "no-proof": "It has no test that proves it, so the change waits for your look.",
  "review-blocked": "The review found a problem the agent could not fix.",
  "review-missing": "The review could not run, so the change waits for your look.",
  answered: "The agent answered and changed nothing more. The change waits as a pull request.",
  ci: "The checks on GitHub stayed red.",
  "no-merge": "Merging was off for this run.",
  stopped: "You stopped it before the merge. The change waits as a pull request.",
  github: "GitHub did not answer, so the change waits as a pull request.",
  result: "The agent's result could not be read. The change waits as a pull request.",
  repairs: "It was still not right after two repairs. The change waits as a pull request.",
  unfinished: "The agent stopped before the repair was done. The change waits as a pull request.",
  lost: "Another run took this job over. The change waits as a pull request.",
  restart: "The hub restarted before the merge. The change waits as a pull request.",
  gate: "The merge gate said no, so the change waits for your look."
};

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five"];

function listWords(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Row 19: one sentence on what was tried. */
function triesUsed(tried: string, facts: EndFacts): AutoRunEnd {
  const all = [...facts.earlier.map((t) => t.end.tried).filter((t): t is string => Boolean(t)), tried];
  const n = Math.max(facts.tries, all.length);
  const counted = new Map<string, number>();
  for (const t of all) counted.set(t, (counted.get(t) ?? 0) + 1);
  const parts = [...counted].map(([t, c]) => (c > 1 ? `${t} (${c} times)` : t));
  const agents = [...new Set([...facts.earlier.map((t) => t.agent), facts.agent])];
  return {
    kind: "tries-used",
    sentence: `${NUMBER_WORDS[n] ?? n} tries did not get it done: ${listWords(parts)}.`,
    detail: `Tried by ${listWords(agents)}. It will not start again by itself.`,
    tried
  };
}

/**
 * The one place an ending is decided. `cause` is what the runner knows; `facts` are the job's
 * tries so far. Rows 3 and 4, and 8, 9 and 19, differ only by what came before.
 */
export function resolveEnd(cause: EndCause, facts: EndFacts): AutoRunEnd {
  const max = facts.maxTries ?? MAX_TRIES;
  switch (cause.cause) {
    case "merged":
      return { kind: "merged", sentence: cause.line ? clip(cause.line, 90).replace(/\.$/, "") : "Fixed and merged" };
    case "already-fixed": {
      const by = cause.fixedBy;
      return {
        kind: "already-fixed",
        sentence: by ? `Already fixed in ${by}` : "Already fixed by another change",
        detail: cause.detail ?? (by ? `The test for it failed before ${by} and passes now, so nothing was changed.` : "The test for it failed on an earlier main and passes now, so nothing was changed."),
        ...(by ? { fixedBy: by } : {})
      };
    }
    case "unproven": {
      const tried = cause.claim === "already-fixed" ? "an unproven \"already fixed\"" : "no way to make it happen";
      const detail = clip([cause.detail, cause.why ? `Not proven: ${cause.why}` : ""].filter(Boolean).join("\n\n"), 1200) || undefined;
      const why = cause.why ? { why: clip(cause.why, 600) } : {};
      const before = facts.earlier.filter((t) => t.end.kind === "second-opinion");
      if (before.length > 0) {
        const agents = new Set([...before.map((t) => t.agent), facts.agent]);
        return {
          kind: "cant-reproduce",
          sentence:
            cause.claim === "already-fixed"
              ? agents.size > 1
                ? "Two agents couldn't prove it is fixed."
                : `${facts.agent} couldn't prove it is fixed in two tries.`
              : agents.size > 1
                ? "Two agents couldn't make it happen."
                : `${facts.agent} couldn't make it happen in two tries.`,
          ...(detail ? { detail } : {}),
          ...why,
          tried,
          claim: cause.claim
        };
      }
      if (facts.tries >= max) return triesUsed(tried, facts);
      return {
        kind: "second-opinion",
        sentence:
          cause.claim === "already-fixed"
            ? `${facts.agent} says it is already fixed but could not prove it. Another agent checks.`
            : `${facts.agent} could not make it happen. Another agent tries.`,
        detail,
        ...why,
        tried,
        claim: cause.claim
      };
    }
    case "unchecked": {
      const detail = clip([`Not checked: ${cause.why}`, cause.detail].filter(Boolean).join("\n\n"), 1200);
      if (cause.limited) {
        return { kind: "waiting-usage", sentence: "Claude is out of usage to check it. It starts again by itself.", detail, waitsFor: "review", ...(cause.until ? { until: cause.until } : {}) };
      }
      const tried = "a check that could not run";
      if (facts.tries >= max) return { ...triesUsed(tried, facts), detail };
      return { kind: "retry", sentence: "The check of its test could not run. Another try starts by itself.", detail, tried };
    }
    case "protected":
      return {
        kind: "protected",
        sentence: `The fix is in ${protectedPlace(cause.paths)}, which a run may not change.`,
        ...(cause.detail ? { detail: clip(cause.detail, 2400) } : {})
      };
    case "decision":
      return {
        kind: "decision",
        sentence: cause.question ? clip(cause.question, 140) : "It needs a decision from you.",
        ...(cause.question && cause.question.trim().length > 140 ? { question: cause.question.trim() } : {}),
        ...(cause.detail ? { detail: clip(cause.detail, 2400) } : {})
      };
    case "too-large":
      return { kind: "too-large", sentence: "The fix is too big for one automatic run.", ...(cause.detail ? { detail: clip(cause.detail, 2400) } : {}) };
    case "pr-open":
      return { kind: "pr-open", sentence: PR_OPEN[cause.why], ...(cause.text ? { detail: clip(cause.text, 1200) } : {}) };
    case "broke": {
      const how = BROKE[cause.how];
      if (facts.tries >= max) return { ...triesUsed(how.tried, facts), ...(cause.text ? { detail: clip(cause.text, 1200) } : {}) };
      return { kind: "retry", sentence: `${how.sentence} Another try starts by itself.`, ...(cause.text ? { detail: clip(cause.text, 1200) } : {}), tried: how.tried };
    }
    case "usage":
      return {
        kind: "waiting-usage",
        sentence: `${facts.agent} is out of usage. It starts again by itself.`,
        ...(cause.text ? { detail: clip(cause.text, 600) } : {}),
        ...(cause.until ? { until: cause.until } : {})
      };
    case "restart":
      return { kind: "interrupted", sentence: "The hub restarted. It runs again by itself." };
    case "stopped":
      return { kind: "stopped", sentence: "Stopped" };
    case "closed":
      return { kind: "closed", sentence: "You closed its pull request" };
    case "undone":
      return { kind: "undone", sentence: "Undone" };
    case "dry-run":
      return { kind: "dry-run", sentence: "Dry run. Nothing was pushed." };
    case "superseded":
      return { kind: "superseded", sentence: "Another run took this job over." };
    default:
      return cause satisfies never;
  }
}

/** The fields an old ledger row has (from before runs wrote `end`). */
export interface LegacyRun {
  status: string;
  reasons?: string[];
  notice?: string;
  title?: string;
  dryRun?: boolean;
  prUrl?: string;
  proof?: { status?: string };
  revert?: { status?: string };
  stranded?: unknown;
  end?: AutoRunEnd;
}

const LEGACY_NO_CHANGE = "The agent found nothing to change.";

/**
 * The ending of any run: the one it wrote, or for a row from before ADR 0065 the closest
 * honest reading of its status and first reason. Null while it runs.
 */
export function endOf(run: LegacyRun): AutoRunEnd | null {
  if (run.revert?.status === "merged") return { kind: "undone", sentence: "Undone" };
  if (run.status === "running") return null;
  if (run.end) return run.end;
  const why = run.reasons?.[0] ? clip(run.reasons[0], 160) : "";
  if (run.status === "merged") return { kind: "merged", sentence: run.title ? clip(run.title, 90) : "Fixed and merged" };
  if (run.dryRun) return { kind: "dry-run", sentence: "Dry run. Nothing was pushed." };
  if (run.status === "ready") return { kind: "pr-open", sentence: why || PR_OPEN.gate };
  if (run.status === "stopped") return { kind: "stopped", sentence: "Stopped" };
  if (run.status === "held") {
    if (run.proof?.status === "already-satisfied") return { kind: "already-fixed", sentence: "Already fixed by another change", ...(why ? { detail: why } : {}) };
    if (run.reasons?.[0] === LEGACY_NO_CHANGE) {
      const said = (run.notice ?? "").trim();
      if (/^needs luka\b/i.test(said)) return { kind: "decision", sentence: clip(said.replace(/^needs luka:?\s*/i, ""), 140) || "It needs a decision from you." };
      return { kind: "cant-reproduce", sentence: said ? clip(said, 140) : "The agent found nothing to change.", claim: "cant-reproduce" };
    }
    return { kind: "tries-used", sentence: why || "It was held with nothing pushed." };
  }
  if (run.stranded) return { kind: "waiting-usage", sentence: why || "Out of usage." };
  return { kind: "retry", sentence: why || "The run broke." };
}

// ---- Who ran it ----

export type AgentEngine = "claude" | "antigravity" | "codex";

/** The agent and model a run really used, in words. Never the model picked for chats. */
export interface RunAgentView {
  engine: AgentEngine;
  /** "Claude", "Gemini", "Codex". */
  family: string;
  /** "Sonnet 5.5", "Gemini 4 Hydrogen", "GPT-6.2-Sol". */
  model: string;
  effort?: string;
}

const FAMILY: Record<AgentEngine, string> = { claude: "Claude", antigravity: "Gemini", codex: "Codex" };

const CLAUDE_LABELS: Record<string, string> = { opus: "Opus 5.5", fable: "Fable 5.2", sonnet: "Sonnet 5.5", haiku: "Haiku 5.5", opusplan: "Opus Plan" };

/** A model id as a name: known aliases first, then the id tidied ("gpt-6.2-sol" → "GPT-6.2-Sol"). */
export function modelLabel(engine: AgentEngine, model: string | undefined): string {
  const id = (model ?? "").trim();
  if (engine === "claude") return CLAUDE_LABELS[id.toLowerCase()] ?? (id ? sentenceCase(id) : "Claude");
  if (engine === "antigravity") {
    if (!id || id === AUTO_RUN_MODEL) return AUTO_RUN_MODEL_LABEL;
    return id
      .split("-")
      .map((part) => sentenceCase(part))
      .join(" ");
  }
  const codex = id || CODEX_DEFAULT_MODEL;
  return codex
    .split("-")
    .map((part) => (/^gpt$/i.test(part) ? "GPT" : sentenceCase(part)))
    .join("-");
}

export function familyOf(slot: number): string {
  return FAMILY[laneEngine(slot).agent];
}

/** What a run ran on, from its own record (`model` and `effort` are written when it starts and when it moves seats). */
export function runAgent(run: { slot: number; model?: string; effort?: string }): RunAgentView {
  const lane = laneEngine(run.slot);
  const effort = run.effort ?? lane.effort;
  return { engine: lane.agent, family: FAMILY[lane.agent], model: modelLabel(lane.agent, run.model ?? lane.model), ...(effort ? { effort } : {}) };
}
