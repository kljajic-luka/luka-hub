import type { BranchPrInfo } from "./gitPr.js";
import type { ProposedCheck, RetroReceipt } from "./retro.js";

/**
 * Lessons become checks, slice 2 (ADR 0072): what happens after Luka taps **Add this check** on a
 * retro card. The hub starts a session in that project's own worktree with the kickoff below, then
 * follows it to a status chip: building, PR open, merged, or needs you.
 */

type CheckBuildStatus = "building" | "pr-open" | "owner-review" | "merged" | "needs-you";

export interface CheckBuildState {
  threadId: string;
  /** New one-tap builds end at an open PR; old in-flight sessions may have a different kickoff. */
  landing?: "pr-only";
  /** Observational identity, never permission. Legacy builds predate this binding. */
  targetRepo?: string | null;
  status: CheckBuildStatus;
  reason: string | null;
  prNumber: number | null;
  prUrl: string | null;
  /** Heads whose CI failed; the second one hands the card back to Luka. */
  failedHeads: string[];
  startedAt: string;
  checkedAt: string;
}

/** CI may fail once and be fixed by the session; the second failing head needs Luka. */
const CHECK_BUILD_MAX_CI_FAILURES = 2;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function readCheck(payload: Record<string, unknown>): ProposedCheck | null {
  const raw = payload.check as Partial<ProposedCheck> | null | undefined;
  if (!raw || typeof raw !== "object") return null;
  const bug = raw.plantedBug;
  if (typeof raw.kind !== "string" || typeof raw.surface !== "string" || typeof raw.message !== "string") return null;
  if (!bug || typeof bug.input !== "string" || typeof bug.expect !== "string") return null;
  return raw as ProposedCheck;
}

export function readCheckBuild(payload: Record<string, unknown>): CheckBuildState | null {
  const raw = payload.checkBuild as Partial<CheckBuildState> | null | undefined;
  if (!raw || typeof raw !== "object" || typeof raw.threadId !== "string") return null;
  return {
    threadId: raw.threadId,
    ...(raw.landing === "pr-only" ? { landing: raw.landing, targetRepo: raw.targetRepo ?? null } : {}),
    status: raw.status ?? "building",
    reason: raw.reason ?? null,
    prNumber: raw.prNumber ?? null,
    prUrl: raw.prUrl ?? null,
    failedHeads: Array.isArray(raw.failedHeads) ? raw.failedHeads.filter((h): h is string => typeof h === "string") : [],
    startedAt: raw.startedAt ?? new Date(0).toISOString(),
    checkedAt: raw.checkedAt ?? raw.startedAt ?? new Date(0).toISOString()
  };
}

/** Only canonical github.com remotes are comparable with a returned PR. Names and paths are not identities. */
export function checkTargetFromRemote(remote: string): string | null {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9-]+\/[a-z0-9_.-]+?)\/?$/i.exec(remote.trim());
  return match?.[1]?.replace(/\.git$/i, "").toLowerCase() || null;
}

/** The session's thread title: one line, under the sidebar's 40-character habit where it can be. */
export function checkThreadTitle(mistake: string): string {
  return `Check · ${clip(mistake, 60)}`;
}

/**
 * The first turn of the session that builds the check. It holds everything the session needs:
 * the check exactly as the card showed it, the proof the ADR asks for, and how to land it. The
 * project's own `AGENTS.md` decides branch names and checks. The build tap is not a merge grant.
 */
export function buildCheckKickoff(opts: {
  workspaceName: string;
  mistake: string;
  check: ProposedCheck;
  whyNotDesign: string;
  receipts: readonly RetroReceipt[];
  lessonsPath: string;
  /** An existing lesson line the check makes unnecessary. */
  replaces: string | null;
}): string {
  const c = opts.check;
  const receipts = opts.receipts.slice(0, 4).map((r) => `- ${clip(r.summary, 160)}`);
  const steps = [
    "Start from a fresh main: `git fetch origin main`, then `git merge --ff-only origin/main` (this worktree is new and has no commits of its own yet).",
    `Build the check on \`${c.surface}\`. Use what is already there; add no new tool or dependency. Its message is the text above, word for word unless the code needs a small change.`,
    "Add a test that feeds the check the planted bug and expects it to fire. Show it red without the check (take the check out, run the test, put it back) and green with it. Keep both outputs for the PR description.",
    "A false alarm may cost one turn at most: a blocking check lets the second attempt through or fails open when it breaks.",
    opts.replaces
      ? `Remove this line from \`${opts.lessonsPath}\`: "${opts.replaces}". If the repo keeps a lessons log, add a one-line pointer to the check there.`
      : `Add no line to \`${opts.lessonsPath}\` for this mistake: the check replaces the lesson, even where AGENTS.md asks for one after a correction.`,
    "Run the project's own full checks, as its AGENTS.md says.",
    "Open a PR in the target project and run its required checks. Leave the PR open for review. Do not merge it, request automatic merge, or bypass a gate. If CI fails, fix it and push again; if it fails a second time, stop and say why.",
    "Never push to main. Ask Luka with the question tool before any change to user-level Claude settings."
  ];
  return [
    `Add one check to ${opts.workspaceName}, from a session retro (Luka Hub ADR 0072: design first, then a check, prose last). Follow this repo's AGENTS.md for branch names and checks. This approval is to build a reviewable PR only, even where agents normally land their own changes.`,
    "",
    `The mistake: ${opts.mistake}`,
    ...(receipts.length ? ["Receipts:", ...receipts] : []),
    "",
    "The check:",
    `- Kind: ${c.kind}`,
    `- Surface (already in this repo): ${c.surface}`,
    `- Rule: ${c.rule}`,
    `- Message the agent will see: "${c.message}"`,
    `- Planted bug: ${c.plantedBug.input}`,
    `- Expected: ${c.plantedBug.expect}`,
    `- Why not a design change: ${opts.whyNotDesign || "not given"}`,
    "",
    "Steps:",
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    "",
    "Finish with the PR link and its state."
  ].join("\n");
}

function slugOf(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .slice(0, 6)
    .join("-");
  return slug || "change";
}

/**
 * A design proposal becomes a kickoff, not a build (ADR 0072). One item per file: a first
 * paragraph of at most 280 characters, detail below a blank line (ADR 0068). It goes into
 * `docs/state/next/` when the repo has that folder, else `docs/plans/`, else `docs/state/next/`.
 */
export function designKickoffFile(opts: {
  mistake: string;
  change: string;
  receipts: readonly RetroReceipt[];
  lessonLine: string;
  replaces: string | null;
  hasStateNext: boolean;
  hasPlans: boolean;
}): { relPath: string; content: string } {
  const dir = opts.hasStateNext || !opts.hasPlans ? "docs/state/next" : "docs/plans";
  const relPath = `${dir}/lesson-design-${slugOf(opts.mistake)}.md`;
  const lead = clip(`Design change from a retro (ADR 0072): ${opts.change}`, 280);
  const content = [
    lead,
    "",
    `The mistake: ${opts.mistake}`,
    "",
    ...(opts.receipts.length ? ["Receipts:", ...opts.receipts.slice(0, 4).map((r) => `- ${clip(r.summary, 160)}`), ""] : []),
    `Until it lands, the lesson line stays: ${opts.replaces ?? opts.lessonLine}`,
    ""
  ].join("\n");
  return { relPath, content };
}

/**
 * The chip's next state, from the session's thread status and its branch's pull request. Merged
 * is final. A closed PR, a failed or waiting session, or CI failing on a second head needs Luka.
 */
export function nextCheckBuild(
  prev: CheckBuildState,
  facts: {
    threadStatus: string | null;
    running: boolean;
    pr: Pick<BranchPrInfo, "number" | "url" | "state" | "checkStatus" | "failingChecks" | "headRefOid"> | null;
    now: string;
  }
): CheckBuildState {
  if (prev.status === "merged") return prev;
  const base = { ...prev, checkedAt: facts.now };
  const pr = facts.pr;
  if (pr) {
    // A moved workspace/same-number PR or replaced branch must not claim somebody else's merge.
    if (prev.landing === "pr-only" && (!prev.targetRepo ||
        pr.url.toLowerCase() !== `https://github.com/${prev.targetRepo}/pull/${pr.number}` ||
        (prev.prNumber !== null && prev.prNumber !== pr.number))) {
      return { ...base, status: "needs-you", reason: "Could not bind this PR to the original project and pull request. Review it in the project; no merge was confirmed." };
    }
    const withPr = { ...base, prNumber: pr.number, prUrl: pr.url };
    if (pr.state === "MERGED") return { ...withPr, status: "merged", reason: null };
    if (pr.state === "CLOSED") return { ...withPr, status: "needs-you", reason: "The PR was closed without merging." };
    const failedHeads =
      pr.checkStatus === "failing" && pr.headRefOid && !prev.failedHeads.includes(pr.headRefOid)
        ? [...prev.failedHeads, pr.headRefOid]
        : prev.failedHeads;
    if (pr.checkStatus === "failing" && failedHeads.length >= CHECK_BUILD_MAX_CI_FAILURES) {
      const which = pr.failingChecks.length ? `: ${pr.failingChecks.slice(0, 3).join(", ")}` : ".";
      return { ...withPr, failedHeads, status: "needs-you", reason: `CI failed twice${which}` };
    }
    if (prev.landing === "pr-only" && pr.state === "OPEN") {
      return { ...withPr, failedHeads, status: "owner-review", reason: "Open for review. The build did not authorize merging; check the target’s requirements before landing." };
    }
    return { ...withPr, failedHeads, status: "pr-open", reason: null };
  }
  if (!facts.running && facts.threadStatus === "error") {
    return { ...base, status: "needs-you", reason: "The session stopped with an error before opening a PR." };
  }
  if (!facts.running && facts.threadStatus === "needs-you") {
    return { ...base, status: "needs-you", reason: "The session is waiting for you." };
  }
  if (!facts.running && facts.threadStatus === "done-unreviewed") {
    return { ...base, status: "needs-you", reason: "The session finished without opening a PR." };
  }
  return { ...base, status: "building", reason: null };
}
