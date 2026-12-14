import type {
  AutoRunAccountView,
  AutoRunCohortView,
  AutoRunEndKind,
  AutoRunFindingView,
  AutoRunLimits,
  AutoRunPhase,
  AutoRunState,
  AutoRunStatus,
  AutoRunView,
  OutcomeVerdict
} from "../types.ts";

/**
 * Pure helpers for the auto-run supervisor (ADR 0027): what the header pill says, how
 * the day timeline reads, the phone-sized receipt, and the per-button action state.
 */

/** The Claude and Codex seats' numbers (`apps/server/src/autoRun/lanes.ts`, ADR 0053 and 0057). */
export const CLAUDE_SLOT = 9;
export const CODEX_SLOT = 8;

/** What Luka reads for a seat: "A1", "A3", "Claude", "Codex". Old runs keep "A2". */
export function laneLabel(slot: number): string {
  return slot === CLAUDE_SLOT ? "Claude" : slot === CODEX_SLOT ? "Codex" : `A${slot}`;
}

export type PillTone = "building" | "attention" | "calm" | "idle" | "stopped";

export interface PillSummary {
  tone: PillTone;
  /** The full words, e.g. "3 agents building", "A3 needs you", "2 merged today". */
  label: string;
  /** What fits at phone widths next to the dot, e.g. "3", "A3", "2". */
  short: string;
  /** Breathing dot: only while an agent is actually working. */
  breathing: boolean;
  needsYou: AutoRunView[];
  running: AutoRunView[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function pillSummary(state: AutoRunState | null): PillSummary | null {
  if (!state) return null;
  const today = state.runs.filter((r) => r.day === "today");
  const running = state.runs.filter((r) => r.status === "running");
  const needsYou = state.runs.filter((r) => r.needsYou);
  const merged = today.filter((r) => r.status === "merged" && !r.dryRun).length;
  const base = { needsYou, running };

  if (state.killSwitch) {
    return { ...base, tone: "stopped", label: "Auto-runs stopped", short: "Off", breathing: false };
  }
  if (needsYou.length > 0) {
    const label = needsYou.length === 1 ? `${laneLabel(needsYou[0].slot)} needs you` : `${needsYou.length} need you`;
    return { ...base, tone: "attention", label, short: needsYou.length === 1 ? `${laneLabel(needsYou[0].slot)}` : String(needsYou.length), breathing: false };
  }
  if (running.length > 0) {
    const building = running.filter((r) => r.phase !== "waiting-ci" && r.phase !== "reviewing" && r.phase !== "merging" && r.phase !== "publishing");
    const label =
      building.length > 0
        ? `${plural(running.length, "agent", "agents")} building`
        : running.length === 1
          ? `${laneLabel(running[0].slot)} ${running[0].phase === "merging" ? "merging" : running[0].phase === "reviewing" ? "in review" : "waiting for CI"}`
          : `${running.length} waiting for CI`;
    return { ...base, tone: "building", label, short: String(running.length), breathing: building.length > 0 };
  }
  if (merged > 0) return { ...base, tone: "calm", label: `${merged} merged today`, short: String(merged), breathing: false };
  return { ...base, tone: "idle", label: "Auto-runs", short: "", breathing: false };
}

export const PHASES: { id: AutoRunPhase; label: string }[] = [
  { id: "preparing", label: "Getting ready" },
  { id: "building", label: "Building" },
  { id: "checking", label: "Checks" },
  { id: "publishing", label: "Publishing" },
  { id: "waiting-ci", label: "CI" },
  { id: "reviewing", label: "Review" },
  { id: "merging", label: "Merging" }
];

export function phaseIndex(phase: AutoRunPhase | undefined): number {
  return phase ? PHASES.findIndex((p) => p.id === phase) : -1;
}

export const STATUS_WORDS: Record<AutoRunStatus, { label: string; tone: "ok" | "warn" | "err" | "idle" | "live" }> = {
  running: { label: "Running", tone: "live" },
  merged: { label: "Merged", tone: "ok" },
  ready: { label: "PR ready", tone: "warn" },
  held: { label: "Held", tone: "idle" },
  failed: { label: "Failed", tone: "err" },
  stopped: { label: "Stopped", tone: "idle" }
};

/** How long a note may be (ADR 0065): the server keeps all of it and gives all of it to the agent. */
export const FRICTION_NOTE_MAX = 4000;

/** A word or two for each ending (ADR 0065). The sentence under it is the server's. */
const END_WORDS: Record<AutoRunEndKind, string> = {
  merged: "Merged",
  "already-fixed": "Already fixed",
  "second-opinion": "Second opinion",
  "cant-reproduce": "Needs detail",
  protected: "Needs you",
  decision: "Needs you",
  "too-large": "Needs you",
  "pr-open": "PR ready",
  retry: "Trying again",
  interrupted: "Trying again",
  "waiting-usage": "Waiting for usage",
  stopped: "Stopped",
  closed: "Closed",
  undone: "Undone",
  "tries-used": "Needs you",
  "dry-run": "Dry run",
  superseded: "Taken over"
};

export function statusWords(run: AutoRunView): { label: string; tone: "ok" | "warn" | "err" | "idle" | "live" } {
  if (run.revert?.status === "running") return { label: "Reverting", tone: "live" };
  if (!run.end) return STATUS_WORDS[run.status];
  const tone = run.end.group === "fixed" ? "ok" : run.end.group === "needs-you" ? "warn" : "idle";
  return { label: END_WORDS[run.end.kind], tone };
}

/** "now", "4 min", "1 h 12 min". */
export function elapsed(fromIso: string, to: Date | string = new Date()): string {
  const ms = (typeof to === "string" ? Date.parse(to) : to.getTime()) - Date.parse(fromIso);
  if (!Number.isFinite(ms) || ms < 60_000) return "now";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}

export function prNumber(url?: string): string | null {
  return url?.match(/\/pull\/(\d+)/)?.[1] ?? null;
}

/** What the run is about: the agent's claim, then the PR title, then its finding. */
export function runTopic(run: AutoRunView): string {
  return run.claim?.topic || run.title || run.finding?.title || (run.status === "running" ? "Reading its finding" : "Auto-run");
}

/** One line about the finding queue (ADR 0032, slice 2): what the next start would claim. */
export function queueLine(state: AutoRunState): string {
  const q = state.findings;
  if (!q) return "";
  const ready = Math.max(0, q.queued - q.waitingForBrowser);
  const parts = [ready === 0 ? "Nothing to claim" : `${ready} ready to claim`];
  if (q.claimed) parts.push(`${q.claimed} being fixed`);
  if (q.needsLuka) parts.push(`${q.needsLuka} need${q.needsLuka === 1 ? "s" : ""} you`);
  if (q.waitingForBrowser) parts.push(`${q.waitingForBrowser} wait${q.waitingForBrowser === 1 ? "s" : ""} for browser proofs`);
  return parts.join(" · ");
}

/** The QA kit's last look at main, in a few words. */
export function sweepLine(state: AutoRunState, now: Date): string | null {
  const s = state.sweep;
  if (!s) return null;
  if (s.status === "running") return "The QA kit is checking main…";
  const when = elapsedSince(s.at, now);
  if (s.status === "failed") return `The QA kit could not check main ${when}: ${s.reason ?? "unknown reason"}`;
  const n = s.issues ?? 0;
  return `The QA kit checked main ${when}: ${n === 0 ? "no issues" : `${n} issue${n === 1 ? "" : "s"}, ${s.created ?? 0} new`}.`;
}

function elapsedSince(iso: string, now: Date): string {
  const min = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

export interface TimelineGroup {
  day: "today" | "yesterday";
  label: string;
  runs: AutoRunView[];
}

/** Finished runs (and today's live ones) by day, newest first. Live runs lead today. */
export function timeline(state: AutoRunState | null): TimelineGroup[] {
  if (!state) return [];
  const byNewest = (a: AutoRunView, b: AutoRunView) => b.startedAt.localeCompare(a.startedAt);
  const groups: TimelineGroup[] = [];
  for (const day of ["today", "yesterday"] as const) {
    const runs = state.runs.filter((r) => r.day === day && r.status !== "running").sort(byNewest);
    if (runs.length) groups.push({ day, label: day === "today" ? "Today" : "Yesterday", runs });
  }
  return groups;
}

/** The phone-sized receipt: what happened, why, and where. Plain lines, no markdown. */
export function receiptLines(run: AutoRunView): string[] {
  const lines: string[] = [];
  const pr = prNumber(run.prUrl);
  if (run.status === "merged") {
    lines.push(`Merged${pr ? ` as PR #${pr}` : ""}${run.mergeCommit ? `, commit ${run.mergeCommit.slice(0, 7)}` : ""}.`);
    if (run.notice) lines.push(run.notice);
  } else if (run.end) {
    // The server's sentence, then what the agent found, then the runner's own notes.
    lines.push(run.end.sentence);
    if (run.end.detail) lines.push(run.end.detail);
    if (pr && run.end.kind === "pr-open") lines.push(`PR #${pr} is open.`);
    for (const why of run.reasons ?? []) if (why !== run.end.sentence && why !== run.end.detail) lines.push(why);
  }
  if (run.claim?.promise) lines.push(run.claim.promise);
  if (run.diff && run.diff.lines > 0) lines.push(`Changed ${plural(run.diff.lines, "line", "lines")} in ${plural(run.diff.files, "file", "files")}.`);
  const spend = spendLine(run);
  if (spend) lines.push(spend);
  const quota = quotaSpentLine(run);
  if (quota) lines.push(quota);
  if (run.repairs?.length) {
    lines.push(`The runner sent it back ${run.repairs.length === 1 ? "once" : plural(run.repairs.length, "time", "times")}: ${run.repairs.map((r) => r.summary).join("; ")}.`);
  }
  if (run.steers?.length) lines.push(`Steered ${plural(run.steers.length, "time", "times")}.`);
  if (run.revert?.status === "merged") lines.push(`Reverted${run.revert.mergeCommit ? ` in ${run.revert.mergeCommit.slice(0, 7)}` : ""}.`);
  if (run.revert?.status === "failed" || run.revert?.status === "ready") {
    lines.push(`The revert did not merge${run.revert.reasons?.[0] ? `: ${run.revert.reasons[0]}` : "."}`);
  }
  if (run.outcome) {
    if (run.outcome.claudeUsage && (run.outcome.claudeUsage.input > 0 || run.outcome.claudeUsage.output > 0)) {
      lines.push(`Claude review used ${compactTokens(run.outcome.claudeUsage.input)} input and ${compactTokens(run.outcome.claudeUsage.output)} output tokens.`);
    }
    if (run.outcome.qcStatus === "measured" && run.outcome.qcPoints !== null) {
      lines.push(`Claude weekly pool: ${run.outcome.qcPoints} points.`);
    } else if (run.outcome.qcStatus === "reset") {
      lines.push("Claude weekly pool: unknown (reset boundary crossed).");
    }
    if (run.status === "merged") {
      const seenText = run.outcome.exposures > 0 ? `Seen ${plural(run.outcome.exposures, "time", "times")} on this surface` : "Not encountered on this surface yet";
      const ageText = run.outcome.mature ? "day 14 reached" : `day ${run.outcome.ageDays} of 14`;
      lines.push(`${seenText} (${ageText}).`);
    }
    if (run.outcome.verdictLabel) {
      lines.push(`Verdict (${run.outcome.verdictVia ?? "receipt"}): ${run.outcome.verdictLabel}.`);
    }
    const t = run.outcome.timing;
    if (t) {
      const fmtMin = (ms: number) => `${Math.round((ms / 60_000) * 10) / 10} min`;
      if (t.fixMs > 0 || t.trainServiceMs > 0) {
        lines.push(
          `Train timing: fix ${fmtMin(t.fixMs)}, train ${fmtMin(t.trainServiceMs)}${t.trainWaitMs > 0 ? ` (waited ${fmtMin(t.trainWaitMs)})` : ""}.`
        );
      }
      if (t.ciExecutions > 0) {
        lines.push(
          `CI checks: ${plural(t.ciExecutions, "PR run", "PR runs")} (${t.ciBilledMinutes} billed min)${t.mainCiExecutions > 0 ? ` + ${t.mainCiExecutions} main` : ""}.`
        );
      }
    }
  }
  return lines;
}

/** One-line reason for a timeline row. */
export function reasonLine(run: AutoRunView): string | null {
  if (run.status === "merged" && run.revert?.status !== "merged") return run.notice ?? null;
  return run.end?.sentence ?? null;
}

// ---- Per-button action state: pending, failed with retry ----

export interface ActionEntry {
  status: "pending" | "failed";
  error?: string;
}

export type ActionState = Record<string, ActionEntry>;

export type ActionEvent = { type: "start"; key: string } | { type: "done"; key: string } | { type: "fail"; key: string; error: string } | { type: "clear"; key: string };

export function actionReducer(state: ActionState, ev: ActionEvent): ActionState {
  const next = { ...state };
  switch (ev.type) {
    case "start":
      next[ev.key] = { status: "pending" };
      return next;
    case "fail":
      next[ev.key] = { status: "failed", error: ev.error };
      return next;
    case "done":
    case "clear":
      delete next[ev.key];
      return next;
    default:
      return state;
  }
}

/** Ids the sheet should mark as seen when it opens: finished runs that wait on Luka. */
export function seenIds(state: AutoRunState | null): string[] {
  return state ? state.runs.filter((r) => r.needsYou).map((r) => r.id) : [];
}

/** Steer placeholder and hint for a run, by whether it is live or picks up again. */
export function steerCopy(run: AutoRunView): { placeholder: string; hint: string } {
  return run.status === "running"
    ? { placeholder: `Steer ${laneLabel(run.slot)}…`, hint: `${laneLabel(run.slot)} pauses, reads this, and carries on in the same conversation.` }
    : { placeholder: `Steer ${laneLabel(run.slot)}…`, hint: `${laneLabel(run.slot)} picks up where it ${run.status === "stopped" ? "stopped" : "left off"}, then goes through the checks and the merge gate again.` };
}

/** "until 3:40 PM" or "until tomorrow 9:00 AM". */
export function pausedUntilText(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toDateString() === d.toDateString();
  return `until ${sameDay ? "" : tomorrow ? "tomorrow " : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} `}${time}`;
}

// ---- Merge train and budget (ADR 0028) ----

/** The runner's size policy (ADR 0032), used when an older server doesn't send it. */
export const DEFAULT_LIMITS: Required<AutoRunLimits> = { productionLines: 300, productionFiles: 6, lines: 600, files: 40 };
/** The runner gives a run this many repair turns before it holds it. */
export const MAX_REPAIRS = 2;

export interface DiffBudget {
  label: string;
  /** The fullest of the budgets, 0 to 1 (capped for the bar). */
  ratio: number;
  tone: "ok" | "warn" | "over";
}

/**
 * "120 of 300 production lines · 2 of 6 files · 340 of 600 in total", warning from 80 %
 * of any limit. Runs or servers from before the production split show the total only.
 */
export function diffBudget(run: AutoRunView, limits: AutoRunLimits = DEFAULT_LIMITS): DiffBudget | null {
  if (!run.diff || (run.diff.lines === 0 && run.diff.files === 0)) return null;
  const d = run.diff;
  const split = d.productionLines !== undefined && d.productionFiles !== undefined && limits.productionLines !== undefined && limits.productionFiles !== undefined;
  const ratios = [d.lines / limits.lines, d.files / limits.files];
  let label = `${d.lines} of ${limits.lines} lines · ${d.files} of ${limits.files} files`;
  if (split) {
    ratios.push(d.productionLines! / limits.productionLines!, d.productionFiles! / limits.productionFiles!);
    label = `${d.productionLines} of ${limits.productionLines} production lines · ${d.productionFiles} of ${limits.productionFiles} files · ${d.lines} of ${limits.lines} in total`;
  }
  const used = Math.max(...ratios);
  return { label, ratio: Math.min(1, used), tone: used > 1 ? "over" : used >= 0.8 ? "warn" : "ok" };
}

/** Mirrors `REPORT_TARGETS.fix` and `ATTEMPT_BUDGET` in apps/server/src/autoRun/budget.ts. */
export const FIX_TARGET = { input: 90_000, output: 14_000, toolCalls: 35 } as const;
export const ATTEMPT_CEILING = { input: 1_200_000, output: 170_000 } as const;

/** 212,345 as "212k", 1,150,000 as "1.2M". */
export function compactTokens(n: number): string {
  if (n >= 1_000_000) return `${Math.round(n / 100_000) / 10}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${Math.round(n / 100) / 10}k`;
  return String(Math.round(n));
}

export interface BudgetUse {
  /** "212k of 900k input · 31k of 130k output · 74 of 200 tool calls" */
  label: string;
  /** The fullest of the turn's ceilings, 0 to 1. */
  ratio: number;
  tone: "ok" | "warn" | "over";
  /** Where the report's target for a fix sits on the bar, 0 to 1. */
  targetAt: number;
  /** The turn is past the report's target for a fix (a note, not a stop). */
  pastTarget: boolean;
  stage: "agent" | "repair" | "wrap-up";
}

/**
 * The running turn against its ceilings (ADR 0032, slice 3). The ceiling is what stops the
 * turn; the target is the report's number for a fix, shown as a tick so Luka sees both.
 */
export function budgetUse(run: AutoRunView): BudgetUse | null {
  const now = run.usage?.now;
  if (!now || run.status !== "running") return null;
  const c = now.ceilings;
  const parts: { used: number; cap?: number; word: string }[] = [
    { used: now.tokens.input, cap: c.inputTokens, word: "input" },
    { used: now.tokens.output, cap: c.outputTokens, word: "output" }
  ];
  const label = [
    ...parts.map((p) => (p.cap ? `${compactTokens(p.used)} of ${compactTokens(p.cap)} ${p.word}` : `${compactTokens(p.used)} ${p.word}`)),
    c.toolCalls ? `${now.toolCalls} of ${c.toolCalls} tool calls` : `${plural(now.toolCalls, "tool call", "tool calls")}`
  ].join(" · ");
  const ratios = [
    c.inputTokens ? now.tokens.input / c.inputTokens : 0,
    c.outputTokens ? now.tokens.output / c.outputTokens : 0,
    c.toolCalls ? now.toolCalls / c.toolCalls : 0
  ];
  const used = Math.max(...ratios);
  const target = c.inputTokens ? FIX_TARGET.input / c.inputTokens : 0.1;
  return {
    label,
    ratio: Math.min(1, used),
    tone: used >= 1 ? "over" : used >= 0.8 ? "warn" : "ok",
    targetAt: Math.min(1, target),
    pastTarget: now.tokens.input > FIX_TARGET.input || now.tokens.output > FIX_TARGET.output || now.toolCalls > FIX_TARGET.toolCalls,
    stage: now.stage
  };
}

/** What a finished run's agent turns used, for its receipt. Null when the run has no usage (runs from before slice 3). */
export function spendLine(run: AutoRunView): string | null {
  const u = run.usage;
  if (!u || u.turns.length === 0) return null;
  const turns = u.turns.length === 1 ? "one turn" : `${u.turns.length} turns`;
  return `Used ${compactTokens(u.total.input)} input and ${compactTokens(u.total.output)} output tokens over ${turns} and ${plural(u.toolCalls, "tool call", "tool calls")}. The report's target for a fix is about ${compactTokens(FIX_TARGET.input)} and ${compactTokens(FIX_TARGET.output)}; the ceiling is ${compactTokens(ATTEMPT_CEILING.input)} and ${compactTokens(ATTEMPT_CEILING.output)} for the whole attempt.`;
}

/** The account's quota windows before and after a run: "Weekly window 6 points, 5-hour window 10 points (account-wide)". */
export function quotaSpentLine(run: AutoRunView): string | null {
  const before = run.quota?.before;
  const after = run.quota?.after;
  if (!before || !after) return null;
  const words = { "5h": "5-hour window", week: "Weekly window" } as const;
  const spent = after.windows
    .map((w) => {
      const b = before.windows.find((x) => x.window === w.window);
      if (!b || w.usedFraction < b.usedFraction) return null;
      if (b.resetsAt && w.resetsAt && Math.abs(Date.parse(w.resetsAt) - Date.parse(b.resetsAt)) > 60_000) return null;
      return `${words[w.window]} ${Math.round((w.usedFraction - b.usedFraction) * 1000) / 10} points`;
    })
    .filter((x): x is string => x !== null);
  return spent.length ? `${spent.join(", ")} of the account's quota (it also counts anything else the account did meanwhile).` : null;
}

/** An account's quota under its card: what is left in the window that limits it, and when it resets. */
export function quotaLine(account: AutoRunAccountView, now: Date): { text: string; tone: "ok" | "warn" } | null {
  const q = account.quota;
  if (!q) return null;
  const window = q.limiting === "5h" ? "5-hour" : q.limiting === "week" ? "weekly" : "";
  const resets = q.resetsAt ? `, resets ${pausedUntilText(q.resetsAt, now).replace(/^until /, "")}` : "";
  if (q.belowMinimum) return { text: q.neededPercent === 0 ? `Waiting for the ${window} window to reset${resets}.` : `Waiting for quota: ${q.headroomPercent}% left in the ${window} window, a run needs ${q.neededPercent ?? 20}%${resets}.`, tone: "warn" };
  return { text: `${q.headroomPercent}% of the ${window} ${account.slot === CLAUDE_SLOT ? "Claude" : account.slot === CODEX_SLOT ? "Codex" : "Gemini"} window left${resets}.`, tone: "ok" };
}

const WIP_WORDS = {
  committed: "Its work so far is one commit on the run's branch, not pushed.",
  uncommitted: "Its work so far stayed in the worktree, uncommitted.",
  none: ""
} as const;

/** "Moved from Claude to A1 at 2:02 PM. Claude's limit was reached. ..." for a run that changed seats. */
export function failoverLine(run: Pick<AutoRunView, "failover">): string | null {
  const f = run.failover;
  if (!f) return null;
  const time = new Date(f.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return [`Moved from ${laneLabel(f.from)} to ${laneLabel(f.to)} at ${time}.`, f.reason, WIP_WORDS[f.wip] ?? ""].filter(Boolean).join(" ");
}

/**
 * The restart of a queue that stopped at a quota wall: when the hub starts the next run, or
 * why it will not. A missed or unknown restart is never tried again, so it reads as a warning.
 */
export function restartLine(run: Pick<AutoRunView, "restart">): { text: string; tone: "plain" | "warn" } | null {
  const r = run.restart;
  if (!r) return null;
  return { text: r.text, tone: r.state === "missed" || r.state === "unknown" || r.state === "failed" ? "warn" : "plain" };
}

/** "Repair 1 of 2: Resolving conflicts with main in App.tsx" while a repair runs. */
export function repairLine(run: AutoRunView): string | null {
  if (!run.repairing) return null;
  return `Repair ${run.repairs?.length ?? 1} of ${MAX_REPAIRS}: ${run.repairing}`;
}

export function shotUrl(runId: string, file: string): string {
  return `/api/auto-runs/${encodeURIComponent(runId)}/shots/${encodeURIComponent(file)}`;
}

/** "390 px, dark" from the QA kit's file names, else the file name. */
export function shotCaption(shot: { file: string; width?: number; theme?: "light" | "dark" }): string {
  return shot.width ? `${shot.width} px${shot.theme ? `, ${shot.theme}` : ""}` : shot.file.replace(/\.png$/i, "");
}

/** What Luka reads after "This got in my way": where his note went. */
export function frictionReply(f: Pick<AutoRunFindingView, "label" | "status" | "frequency">, created: boolean): string {
  if (f.status === "needs-luka") return `Added as ${f.label}. It touches a decision you declined, so it waits for you in Auto-runs.`;
  if (f.status === "resolved" || f.status === "declined" || f.status === "reverted") {
    return `This matches ${f.label}, which is already ${f.status}. Noted again (${f.frequency} times); it stays closed unless you queue it again in Auto-runs.`;
  }
  if (!created) return `Already in the queue as ${f.label}; now seen ${f.frequency} times, so it moves up.`;
  return `Added as ${f.label}. The next auto-run batch can take it.`;
}

// ---- Day-14 outcomes, attention timer & cohort summary (ADR 0032 slice 5) ----

export const VERDICT_OPTIONS: ReadonlyArray<{ value: OutcomeVerdict; label: string }> = [
  { value: "kept_noticed", label: "Kept & noticed" },
  { value: "kept_unnoticed", label: "Kept, no difference noticed" },
  { value: "undo_dislike", label: "Undo / dislike" },
  { value: "not_seen", label: "Haven't seen yet" }
];

export const VERDICT_TEXT: Record<OutcomeVerdict, string> = {
  kept_noticed: "kept & noticed",
  kept_unnoticed: "kept, no difference noticed",
  undo_dislike: "undo / dislike",
  not_seen: "haven't seen yet"
};

/**
 * Pure active-owner attention timer (R12): accumulates visible active interaction ms
 * while ignoring hidden tabs and idle gaps longer than `idleMs` (default 2 min).
 */
export function createAttentionTimer(opts: { now?: () => number; idleMs?: number; visible?: () => boolean } = {}) {
  const now = opts.now ?? (() => Date.now());
  const idleMs = opts.idleMs ?? 120_000;
  const visible = opts.visible ?? (() => (typeof document === "undefined" ? true : document.visibilityState === "visible"));
  let running = false;
  let lastTick = 0;
  let lastActivity = 0;
  let accumulated = 0;

  const commit = (at: number) => {
    if (!running || !visible()) {
      lastTick = at;
      return;
    }
    const boundedEnd = Math.min(at, lastActivity + idleMs);
    if (boundedEnd > lastTick) accumulated += boundedEnd - lastTick;
    lastTick = at;
  };

  return {
    start() {
      const at = now();
      running = true;
      lastTick = at;
      lastActivity = at;
    },
    touch() {
      const at = now();
      if (running) commit(at);
      else {
        running = true;
        lastTick = at;
      }
      lastActivity = at;
    },
    pause() {
      if (!running) return;
      commit(now());
      running = false;
    },
    take(): number {
      const at = now();
      if (running) commit(at);
      lastActivity = at;
      const out = Math.round(accumulated);
      accumulated = 0;
      return out;
    },
    peek(): number {
      const at = now();
      if (!running || !visible()) return Math.round(accumulated);
      const boundedEnd = Math.min(at, lastActivity + idleMs);
      return Math.round(accumulated + Math.max(0, boundedEnd - lastTick));
    }
  };
}

export interface CohortDisplay {
  headline: string;
  details: string[];
}

export function cohortDisplay(view: AutoRunCohortView | undefined): CohortDisplay | null {
  if (!view) return null;
  const { k14, slots, costs } = view.summary;
  const totalActivity =
    k14.confirmed + k14.pendingCensored + k14.unknownMature + k14.revertedOrDisliked + k14.keptNoDifference + slots.requested;
  if (totalActivity === 0 && view.awaitingVerdict.length === 0) return null;

  const headline = `${k14.confirmed} kept & noticed (K14) · ${k14.pendingCensored} pending day-14 · ${Math.round(k14.smoothedPrecision * 100)}% smoothed`;
  const qg =
    costs.qgStatus === "measured"
      ? `${costs.qgKnownPoints} pts${costs.qgPerK14 !== null ? ` (${costs.qgPerK14}/K14)` : ""}`
      : costs.qgStatus === "partial"
        ? `${costs.qgKnownPoints} pts + reset/unknown`
        : "unknown";
  const qc =
    costs.qcStatus === "measured"
      ? `${costs.qcKnownPoints} pts${costs.qcPerK14 !== null ? ` (${costs.qcPerK14}/K14)` : ""}`
      : costs.qcStatus === "partial"
        ? `${costs.qcKnownPoints} pts + reset/unknown`
        : "unknown";
  const owner = `${costs.activeOwnerMinutes} min${costs.activeMinutesPerK14 !== null ? ` (${costs.activeMinutesPerK14}/K14)` : ""}`;
  const details = [
    `Mature bounds ${k14.lowerBound}..${k14.upperBound} (${k14.unknownMature} unknown at maturity, ${k14.revertedOrDisliked} reverted/disliked).`,
    `Owner time A: ${owner} · Google QG: ${qg} · Claude QC: ${qc}.`
  ];
  const tp = view.summary.throughput;
  if (tp && (tp.candidatesProduced > 0 || tp.trainServiceMinutes.count > 0 || tp.ci.prExecutions > 0 || tp.fixMinutes.count > 0)) {
    details.push(
      `Train F: p50 ${tp.fixMinutes.p50Minutes} / p90 ${tp.fixMinutes.p90Minutes} min · T: p50 ${tp.trainServiceMinutes.p50Minutes} / p90 ${tp.trainServiceMinutes.p90Minutes} min (${tp.queueWaitMinutes.waitedRuns} waited, depth ${tp.queueWaitMinutes.maxQueueDepth}).`
    );
    details.push(
      `CI billed: ${tp.ci.totalBilledMinutes} min (${tp.ci.prExecutions} PR + ${tp.ci.mainExecutions} main${tp.ci.monthlyProjectedMinutes !== null ? `, ~${tp.ci.monthlyProjectedMinutes}/30d` : ""}) · ${tp.saturation.note}`
    );
  }
  return { headline, details };
}
