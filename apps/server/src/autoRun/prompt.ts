import fs from "node:fs";
import path from "node:path";
import { SIZE_LIMITS, type SizeLimits } from "./guardrails.js";
import type { AutoRunClaim, AutoRunDiff, AutoRunRecord, AutoRunRepair } from "./ledger.js";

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
  /** The run's own folder (outside the repo): claim, board, result, scratch and screenshots. */
  runDir: string;
  claimFile: string;
  boardFile: string;
  resultFile: string;
  /** Where the agent writes its proof spec (ADR 0032). */
  proofFile: string;
}

export function fillAutoRunPrompt(template: string, vars: PromptVars): string {
  const values: Record<string, string> = {
    ACCOUNT: vars.account,
    LANE_NAME: vars.lane.name,
    LANE_FOCUS: vars.lane.focus,
    CONTEXT: vars.context.trim() || "- (none)",
    RUN_DIR: vars.runDir,
    CLAIM_FILE: vars.claimFile,
    BOARD_FILE: vars.boardFile,
    RESULT_FILE: vars.resultFile,
    PROOF_FILE: vars.proofFile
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
  const topic = clipWords(lines[0], 160);
  const promise = lines.slice(1).join(" ").trim();
  return promise ? { topic, promise: clipWords(promise, 400) } : { topic };
}

/**
 * Shortens text to at most `max` characters at a word boundary, with an ellipsis, so a
 * title never ends mid-word ("...up to 44 pt tou"). A single word longer than the limit
 * is cut hard.
 */
export function clipWords(text: string, max: number): string {
  const s = text.replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const room = s.slice(0, Math.max(1, max - 1));
  const cut = room.lastIndexOf(" ");
  const head = cut >= Math.floor(max * 0.5) ? room.slice(0, cut) : room;
  return `${head.replace(/[\s,;:.(\u2013\u2014-]+$/u, "")}…`;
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

/** What a repair turn has to fix, in the runner's words (ADR 0028). */
export interface RepairRequest {
  kind: AutoRunRepair["kind"];
  /** The runner's reasons, as they would appear on a held run. */
  reasons: string[];
  /** Conflicting files (conflict) or the failing check's output tail (checks). */
  details?: string;
}

/** One plain line for the card while the repair runs. */
export function repairSummary(r: RepairRequest): string {
  if (r.kind === "conflict") {
    const files = (r.details ?? "").split("\n").map((f) => f.trim()).filter(Boolean);
    const names = files.slice(0, 2).map((f) => f.split("/").pop());
    return files.length ? `Resolving conflicts with main in ${names.join(", ")}${files.length > 2 ? ` and ${files.length - 2} more` : ""}` : "Resolving conflicts with main";
  }
  if (r.kind === "checks") return clipWords(`Fixing a red check: ${r.reasons[0] ?? "the local checks failed"}`, 120);
  if (r.kind === "proof") return clipWords(`Fixing the proof: ${r.reasons[0] ?? "the proof did not hold"}`, 120);
  if (r.kind === "review") return clipWords(`Answering the review: ${r.reasons[0]?.replace(/^The pre-merge review blocked it: /, "") ?? "the review blocked it"}`, 120);
  return clipWords(`Fixing the guardrails: ${r.reasons[0] ?? "the diff is outside the limits"}`, 120);
}

/**
 * The repair turn resumes the same conversation (ADR 0028), so it only says what went
 * wrong and what "done" means. Outputs are short tails, never whole logs.
 */
export function buildRepairPrompt(r: RepairRequest, vars: { resultFile: string; boardFile: string; attempt: number; maxAttempts: number }): string {
  const head = `The runner checked your work before publishing and needs one more pass from you (repair ${vars.attempt} of ${vars.maxAttempts}).`;
  const why = r.reasons.map((x) => `- ${x}`).join("\n");
  let task: string;
  if (r.kind === "conflict") {
    task = [
      "Another run merged into main while you worked, and your commits no longer rebase cleanly.",
      r.details?.trim() ? `Conflicting files:\n\n${r.details.trim().split("\n").map((f) => `- ${f}`).join("\n")}` : "",
      "Run `git rebase origin/main` (origin/main is already fetched). Resolve every conflict so both changes keep working: keep main's behavior and re-apply yours on top. Then `git add` the files and `git rebase --continue` until the rebase is done. Never use `--skip`, never drop main's changes, never push."
    ]
      .filter(Boolean)
      .join("\n\n");
  } else if (r.kind === "checks") {
    task = [
      "A required check failed in your worktree.",
      r.details?.trim() ? `The end of its output:\n\n\`\`\`\n${r.details.trim()}\n\`\`\`` : "",
      "Fix the cause (not the test's expectation, unless the expectation is wrong), and commit the fix."
    ]
      .filter(Boolean)
      .join("\n\n");
  } else if (r.kind === "proof") {
    task = [
      "The runner checked your proof (the red commit and proof.json) and it does not hold.",
      r.details?.trim() ? r.details.trim() : "",
      "The proof files are frozen since your red commit: never edit, rename or delete them, and never change proof.json to fit. Fix the production code so the frozen proof passes, and commit."
    ]
      .filter(Boolean)
      .join("\n\n");
  } else if (r.kind === "review") {
    task = [
      "An independent reviewer read the whole diff and blocked the merge. Its findings:",
      r.details?.trim() ? r.details.trim() : "",
      "Fix each finding in the code (or, if a finding is wrong, make the code's intent unmistakable), keep the proof files untouched, and commit."
    ]
      .filter(Boolean)
      .join("\n\n");
  } else {
    task = [
      `Your diff is outside the limits the runner enforces: at most ${SIZE_LIMITS.productionLines} changed production lines in ${SIZE_LIMITS.productionFiles} production files, and ${SIZE_LIMITS.lines} changed lines in total with tests and docs (${SIZE_LIMITS.files} files at most). Additions plus deletions; a rename counts both paths.`,
      "Bring it back inside: revert any change to a protected path, and if it is too big, keep the one outcome you claimed and drop what is not essential to it. Never delete or weaken a test to get under the limit, and never touch the proof files. Do not split the work into a second change: if the core does not fit, say so in the result file and Luka decides. Commit the result. The board file shows the live size of your diff."
    ].join("\n\n");
  }
  return [
    head,
    "",
    why,
    "",
    task,
    "",
    "Then run the four checks once (`node ops/qa/checks.mjs` prints a short summary), make sure everything is committed, and rewrite the result file `" +
      vars.resultFile +
      "` if the change is now different (otherwise leave it). Board: `" +
      vars.boardFile +
      "`."
  ].join("\n");
}

/** A run as the board shows it to the other runs. */
export interface BoardRun {
  id: string;
  slot: number;
  laneName: string;
  status: AutoRunRecord["status"];
  phase?: AutoRunRecord["phase"];
  claim?: AutoRunClaim;
  title?: string;
  reasons?: string[];
  filesTouched?: string[];
  prUrl?: string;
}

/**
 * The board (ADR 0028): one small markdown file per run, in its own run folder, that the
 * runner rewrites while the runs work. It replaces the shared claims folder: each run
 * sees the others' topics, promises and the files they are editing right now, today's
 * held work it must not redo, and its own diff budget.
 */
export function renderBoard(o: {
  self: BoardRun;
  others: BoardRun[];
  diff?: AutoRunDiff;
  limits: SizeLimits;
  at: Date;
}): string {
  const hhmm = `${String(o.at.getHours()).padStart(2, "0")}:${String(o.at.getMinutes()).padStart(2, "0")}`;
  const lines: string[] = [`# Board for A${o.self.slot} (the runner rewrites this file; last update ${hhmm})`, ""];
  const l = o.limits;
  lines.push("## Your diff so far", "");
  if (o.diff) {
    const prodLines = o.diff.productionLines ?? o.diff.lines;
    const prodFiles = o.diff.productionFiles ?? o.diff.files;
    lines.push(
      `${prodLines} of ${l.productionLines} production lines in ${prodFiles} of ${l.productionFiles} production files; ${o.diff.lines} of ${l.lines} lines and ${o.diff.files} of ${l.files} files in total with tests and docs (against main, committed or not).`
    );
    const fuller = Math.max(prodLines / l.productionLines, prodFiles / l.productionFiles, o.diff.lines / l.lines, o.diff.files / l.files);
    if (fuller > 0.8) lines.push("", "You are close to the limit: finish the core and stop adding. Never delete tests to make room.");
  } else {
    lines.push(`Nothing yet. Limits: ${l.productionLines} production lines in ${l.productionFiles} production files, ${l.lines} lines in total with tests and docs, ${l.files} files.`);
  }
  const live = o.others.filter((r) => r.status === "running");
  lines.push("", "## The other runs right now", "");
  if (live.length === 0) lines.push("- None.");
  for (const r of live) {
    const files = r.filesTouched ?? [];
    lines.push(`- A${r.slot} (${r.laneName}), ${r.phase ?? "working"}: ${r.claim?.topic ?? "no topic claimed yet"}`);
    if (r.claim?.promise) lines.push(`  Promise: ${clipWords(r.claim.promise, 240)}`);
    if (files.length) lines.push(`  Editing: ${files.slice(-6).join(", ")}${files.length > 6 ? ` (+${files.length - 6} more)` : ""}`);
  }
  const done = o.others.filter((r) => r.status !== "running" && (r.claim?.topic || r.title));
  if (done.length) {
    lines.push("", "## Already built today or yesterday (pick something else)", "");
    for (const r of done.slice(0, 12)) {
      const what = r.title ?? r.claim?.topic ?? "";
      const state = r.status === "merged" ? "merged" : r.status === "ready" ? "PR open" : r.status;
      const why = r.status !== "merged" && r.reasons?.[0] ? ` (${clipWords(r.reasons[0].replace(/\.$/, ""), 90)})` : "";
      lines.push(`- A${r.slot}, ${state}: ${what}${why}`);
    }
  }
  lines.push(
    "",
    "If another run is editing a file you need, keep your edit there small (wiring only) and put the logic in a new module, so both changes merge cleanly."
  );
  return `${lines.join("\n")}\n`;
}
