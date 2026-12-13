import type { QuotaJob, QuotaJobState, QuotaWindowRow } from "../quotaClock.js";
import type { InterruptedWork } from "../usage/quotaWall.js";
import { laneLabel } from "./lanes.js";

/**
 * Failover at a quota wall (agents plan, slice e; ADR 0057 decision 8). A run whose seat ran
 * out of usage moves once to the next seat with room, in the same worktree and under the
 * same run id, so its claim, its fencing token, its budget and its frozen red test all carry
 * over unchanged. The decisions are here as pure functions; the runner does the Git and the
 * ledger.
 */

/** What the runner knows about one seat when a run looks for another one. */
export interface SeatCheck {
  slot: number;
  signedIn: boolean;
  paused: boolean;
  working: boolean;
  /** The engine can start on this Mac (binary and model). */
  available: boolean;
  /** Its quota gate; `null` when the quota could not be read (the seat is then tried). */
  room: { ok: boolean } | null;
}

/** Why a seat cannot take a run over, or null when it can. */
export function seatUnfit(seat: SeatCheck): string | null {
  if (!seat.signedIn) return "is not signed in";
  if (seat.paused) return "is paused";
  if (seat.working) return "is working";
  if (!seat.available) return "is not available on this Mac";
  if (seat.room && !seat.room.ok) return "is out of usage";
  return null;
}

/** One sentence for a run that stays where it is: every other seat and what holds it back. */
export function noSeatSentence(unfit: readonly { slot: number; why: string }[]): string {
  if (unfit.length === 0) return "No other seat is set up, so the run stopped here.";
  return `No other seat could take over: ${unfit.map((s) => `${laneLabel(s.slot)} ${s.why}`).join(", ")}.`;
}

/**
 * What to do with the work in progress before the next seat starts. The proof needs the
 * branch's first commit to be the red test alone (`proof.ts`), so the runner commits only on
 * top of a commit the agent already made. Before that the work stays in the worktree,
 * uncommitted, and the next seat makes the red commit itself.
 */
export function wipPlan(state: { commits: number; dirty: boolean }): "commit" | "leave" | "none" {
  if (!state.dirty) return "none";
  return state.commits > 0 ? "commit" : "leave";
}

export const WIP_COMMIT_SUBJECT = "wip: work in progress at a usage limit";

export interface FailoverBrief {
  /** The run's own prompt, whole. */
  original: string;
  from: number;
  to: number;
  /** Whose limit was reached, in one sentence. */
  reason: string;
  wip: "committed" | "uncommitted" | "none";
  commit?: string;
  /** `git log --oneline` of the run's branch, oldest first. */
  commits: readonly string[];
  /** `git status --short` and `git diff --stat`, already clipped. */
  diffSummary: string;
  /** The files the stopped turn changed and the commands it ran (`interruptedWork`). */
  work: InterruptedWork | null;
  /** What the runner had asked for in the stopped turn, when it was not the first brief: a repair with its check or proof output, or Luka's steer. */
  pending?: string;
  /** The proof's last verdict, in one sentence. */
  proof?: string;
  boardFile: string;
  resultFile: string;
  claimFile: string;
  proofFile: string;
}

/**
 * The first prompt of the seat that takes over. It carries the run's prompt, the board, the
 * diff summary, the last check or proof output and what the stopped turn had already done,
 * and it repeats the proof's rule in the place where the next engine could break it.
 */
export function buildFailoverPrompt(b: FailoverBrief): string {
  const lines = [
    `You are taking over an autonomous run from ${laneLabel(b.from)}: ${b.reason} You are ${laneLabel(b.to)}. The run, its finding, its budget and its worktree stay the same; only the engine changed.`,
    "",
    "## What is already there",
    "",
    b.commits.length
      ? `Commits on this branch since main, oldest first:\n\n${b.commits.map((c) => `- ${c}`).join("\n")}`
      : "No commit yet on this branch.",
    "",
    b.wip === "committed"
      ? `The runner committed the unfinished work as its own commit (${b.commit ?? "the newest one"}), so nothing was lost. It is not pushed. Build on it; fix or replace what is wrong in new commits.`
      : b.wip === "uncommitted"
        ? "The unfinished work is in the worktree, uncommitted: the runner did not commit it, because the first commit on this branch must be the red test alone. Keep what is right, then commit the red test first and only then the change."
        : "The worktree had no uncommitted change.",
    ""
  ];
  if (b.commits.length) {
    lines.push(
      "The first commit above is the frozen red test. Never amend, rebase away or reorder it, and never edit, rename or delete the files it added. Never change the proof file to fit.",
      ""
    );
  }
  if (b.diffSummary.trim()) lines.push("The change so far:", "", "```", b.diffSummary.trim(), "```", "");
  const work = b.work;
  if (work?.files.length) {
    lines.push("Files the stopped turn left changed:", ...work.files.map((f) => `- ${f}`), ...(work.moreFiles ? [`- and ${work.moreFiles} more (see Git)`] : []), "");
  }
  if (work?.commands.length) {
    lines.push(
      "Commands the stopped turn already ran, in order:",
      ...(work.earlierCommands ? [`- ${work.earlierCommands} earlier ${work.earlierCommands === 1 ? "command" : "commands"} not listed`] : []),
      ...work.commands.map((c) => `- \`${c.command}\`${c.exitCode === null ? "" : ` (exit ${c.exitCode})`}`),
      ""
    );
  }
  lines.push(
    "First read `git status` and `git log origin/main..HEAD`, the claim file `" + b.claimFile + "` and the board `" + b.boardFile + "` (the other runs and this run's budget, which already counts what the first engine used).",
    "Do not repeat a finished step, and do not run a command again that already ran unless you need its output. If `" + b.proofFile + "` or `" + b.resultFile + "` exists, check it against what is committed and rewrite it if it is wrong or missing.",
    ""
  );
  if (b.proof) lines.push(`The proof's last verdict: ${b.proof}`, "");
  if (b.pending?.trim()) lines.push("## What the runner had asked for when the limit hit", "", b.pending.trim(), "");
  lines.push("## The run's brief", "", b.original.trim(), "");
  return lines.join("\n");
}

/** Keeps a block of command output short enough for a prompt: its first lines and a count. */
export function clipLines(text: string, maxLines = 40, maxChars = 3000): string {
  const lines = text.split("\n").filter((l) => l.trim());
  const kept = lines.slice(0, maxLines).join("\n").slice(0, maxChars);
  return lines.length > maxLines ? `${kept}\n(${lines.length - maxLines} more lines)` : kept;
}

/** A seat's quota windows as the reset clock holds them. */
export interface SeatWindows {
  slot: number;
  rows: readonly QuotaWindowRow[];
}

/**
 * The reset a stopped queue waits for. A seat that is out comes back when the last of its
 * used-up windows resets; the queue waits for the seat that comes back first. A seat counts
 * only when the provider itself reported every one of those resets: the hub never guesses a
 * time to start work at.
 */
export function restartWindow(seats: readonly SeatWindows[], now: number): { slot: number; row: QuotaWindowRow } | null {
  let best: { slot: number; row: QuotaWindowRow } | null = null;
  for (const seat of seats) {
    const full = seat.rows.filter((r) => r.usedFraction >= 0.99 && r.resetsAt !== null && r.resetsAt > now);
    if (full.length === 0 || full.some((r) => r.confidence !== "reported")) continue;
    const last = full.reduce((a, b) => ((b.resetsAt as number) > (a.resetsAt as number) ? b : a));
    if (!best || (last.resetsAt as number) < (best.row.resetsAt as number)) best = { slot: seat.slot, row: last };
  }
  return best;
}

/** What a restart job carries: the run that stopped, and how it had been started. */
export interface RestartPayload {
  runId: string;
  dryRun?: boolean;
  noMerge?: boolean;
}

export function readRestartPayload(value: unknown): RestartPayload | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<RestartPayload>;
  if (typeof raw.runId !== "string" || !raw.runId) return null;
  return { runId: raw.runId, ...(raw.dryRun === true ? { dryRun: true } : {}), ...(raw.noMerge === true ? { noMerge: true } : {}) };
}

/** The restart of a stopped run, as its card shows it. */
export interface RestartView {
  state: QuotaJobState | "none";
  /** When the hub starts, or started, the next run (ISO); absent when nothing waits. */
  at?: string;
  /** The seat whose reset it waits for. */
  slot?: number;
  /** One plain sentence. */
  text: string;
}

const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * One sentence per state of the restart job. A missed job (the hub or the Mac was off) and
 * an unknown one (the hub stopped while it started) are never tried again, and say so.
 */
export function restartView(job: Pick<QuotaJob, "state" | "dueAt" | "result"> | null, o: { slot?: number; refused?: string } = {}): RestartView {
  if (!job) return { state: "none", text: `No restart is waiting. ${o.refused ?? "The reset clock is not running on this hub."}` };
  const at = new Date(job.dueAt).toISOString();
  const seat = o.slot !== undefined ? `${laneLabel(o.slot)}'s` : "the";
  const base = { state: job.state, at, ...(o.slot !== undefined ? { slot: o.slot } : {}) };
  switch (job.state) {
    case "waiting":
      return { ...base, text: `The hub starts the next run at ${clock(job.dueAt)}, one minute after ${seat} limit resets, if the kill switch is off and today's cap has room.` };
    case "running":
      return { ...base, text: "The hub is starting the next run now." };
    case "done":
      return { ...base, text: job.result ?? "The hub started the next run after the reset." };
    case "failed":
      return { ...base, text: `The restart at ${clock(job.dueAt)} did not start a run. ${job.result ?? ""}`.trim() };
    case "missed":
      return { ...base, text: `The restart at ${clock(job.dueAt)} was missed: the hub was not running then. It is not tried again; start a run yourself.` };
    case "cancelled":
      return { ...base, text: "The restart was cancelled." };
    default:
      return { ...base, text: `The hub stopped while the restart at ${clock(job.dueAt)} was starting, so it is unknown whether a run began. It is not tried again; check the runs below.` };
  }
}
