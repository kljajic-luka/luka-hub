import fs from "node:fs";
import path from "node:path";
import type { AutoRunClaim } from "./ledger.js";

/**
 * The three parallel runs each get a lane (ADR 0026), taken from the product direction,
 * so they don't all pick the same gap. Slot n always gets lane n.
 */
export interface AutoRunLane {
  id: string;
  name: string;
  focus: string;
}

export const AUTO_RUN_LANES: readonly AutoRunLane[] = [
  {
    id: "day-one",
    name: "Day one",
    focus:
      "A new user with an intention: creating a project or company, the first brief, the first agent run, and the first useful result. What do they have to figure out that the app could do or explain for them?"
  },
  {
    id: "coming-back",
    name: "Coming back",
    focus:
      "A returning user: what moved forward while they were away, what needs their judgment, and where they pick up. What do they have to reconstruct that the app already knows?"
  },
  {
    id: "on-the-phone",
    name: "On the phone",
    focus:
      "The same workflows at phone width (390 px and 320 px) and through the iPhone app: touch targets, reading results, giving a verdict and resuming work one-handed."
  }
];

export function laneForSlot(slot: number): AutoRunLane {
  return AUTO_RUN_LANES[(slot - 1) % AUTO_RUN_LANES.length];
}

export interface PromptVars {
  account: string;
  lane: AutoRunLane;
  context: string;
  claimsDir: string;
  claimFile: string;
  resultFile: string;
}

export function fillAutoRunPrompt(template: string, vars: PromptVars): string {
  const values: Record<string, string> = {
    ACCOUNT: vars.account,
    LANE_NAME: vars.lane.name,
    LANE_FOCUS: vars.lane.focus,
    CONTEXT: vars.context.trim() || "- (none)",
    CLAIMS_DIR: vars.claimsDir,
    CLAIM_FILE: vars.claimFile,
    RESULT_FILE: vars.resultFile
  };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (whole, key: string) => values[key] ?? whole);
}

export function readPromptTemplate(repoDir: string): string {
  return fs.readFileSync(path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"), "utf8");
}

export interface PrSummary {
  number: number;
  title: string;
  headRefName: string;
}

/** Open and recently merged PRs as a short bullet list for the prompt (titles only). */
export function formatPrContext(open: PrSummary[], merged: PrSummary[]): string {
  const clean = (s: string) => s.replace(/[\r\n`]+/g, " ").slice(0, 120);
  const lines: string[] = [];
  for (const pr of open) lines.push(`  - open #${pr.number}: ${clean(pr.title)} (\`${clean(pr.headRefName)}\`)`);
  for (const pr of merged) lines.push(`  - merged #${pr.number}: ${clean(pr.title)}`);
  return lines.join("\n");
}

/**
 * The claim file: the topic on the first line, the acceptance test after it
 * ("Today, when I ___, I have to ___. After this change, I can ___."). Older one-line
 * claims are just a topic.
 */
export function parseClaim(text: string): AutoRunClaim | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*#>\s]+/, "").trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const topic = clip(lines[0], 160);
  const promise = lines.slice(1).join(" ").trim();
  return promise ? { topic, promise: clip(promise, 400) } : { topic };
}

export function readClaim(file: string): AutoRunClaim | null {
  try {
    return parseClaim(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Luka's follow-up for a stopped or still-working run (ADR 0027 decision 3). It resumes the
 * same agy conversation, so it only has to restate the rules that matter at the end.
 */
export function buildSteerPrompt(message: string, vars: { resultFile: string; claimFile: string }): string {
  return [
    `Luka stopped you to steer this run. His message:`,
    "",
    message.trim(),
    "",
    "Follow it within the same hard limits as before. Keep one focused improvement. If the topic or the acceptance test changes, update the claim file `" +
      vars.claimFile +
      "` (topic on the first line, acceptance test on the second).",
    "When you are done, run the four checks, commit, and rewrite the result file `" +
      vars.resultFile +
      "` with the same JSON shape as before."
  ].join("\n");
}

/**
 * The same steer as a fresh conversation, for when agy can't resume the stopped one: the
 * original brief plus the steer, so nothing Luka said is lost.
 */
export function buildSteerFallbackContext(originalPrompt: string): string {
  return [
    "You are continuing an autonomous run whose earlier conversation could not be resumed.",
    "Its work so far is committed (or left uncommitted) in the current worktree: read `git log origin/main..HEAD` and `git status` first.",
    "The original brief follows.",
    "",
    originalPrompt
  ].join("\n");
}
