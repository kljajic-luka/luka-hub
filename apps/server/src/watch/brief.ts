import type { QuotaWindow } from "@luka-ai-hub/core";
import type { AutoRunCohortSummary, VerdictCandidate } from "../autoRun/outcomes.js";
import type { ProjectDigest } from "../company/digest.js";
import { shotUrl } from "../company/shots.js";
import type { UpdateReceipt } from "../updateReceipt.js";
import type { CiRunStatus, PrStatus } from "./github.js";
import type { QuotaStatus } from "./quota.js";
import type { DriftItem } from "./stateDrift.js";
import type { ObservationStatus } from "./store.js";
import { worstLevel, type SystemStatus } from "./system.js";

/**
 * The 07:15 morning brief (ADR 0024 decision 9), built from one collector pass.
 * Pure and deterministic: the same snapshot always gives the same brief. Times
 * are relative to `collectedAt`, so the text doesn't depend on the time zone.
 */

export interface CollectorError {
  collector: string;
  message: string;
}

export interface WatchSnapshot {
  collectedAt: string;
  repos: string[];
  /** False when no GitHub token is set (CI and PR sections are skipped). */
  githubConfigured: boolean;
  ci: CiRunStatus[];
  openPrs: PrStatus[];
  /** PRs merged in the last 24 hours. */
  mergedPrs: PrStatus[];
  stateDrift: DriftItem[];
  quota: QuotaStatus;
  system: SystemStatus | null;
  /** Hub review items (decisions, ideas, lessons) waiting for Luka. */
  pendingReviewItems: number | null;
  /** Autonomous runs of the last 24 hours (ADR 0027 decision 7); absent when off. */
  autoRuns?: AutoRunDigest | null;
  /** The projects the hub improves (ADR 0046); absent where it sweeps none. */
  projects?: ProjectDigest[];
  /** What the last hub update or rollback of the past day did. */
  update?: UpdateReceipt;
  errors: CollectorError[];
}

export interface AutoRunDigestRun {
  slot: number;
  status: "running" | "merged" | "ready" | "held" | "failed" | "stopped";
  title?: string;
  reason?: string;
  prUrl?: string;
  startedAt: string;
  dryRun?: boolean;
  reverted?: boolean;
}

export interface AutoRunDigestCohort {
  confirmedK14: number;
  pendingCensored: number;
  unknownMature: number;
  revertedOrDisliked: number;
  activeOwnerMinutes: number;
  qgKnownPoints: number;
  qgStatus: string;
  qcKnownPoints: number;
  qcStatus: string;
}

export interface AutoRunDigest {
  runs: AutoRunDigestRun[];
  paused: { slot: number; until: string; reason: "quota" | "luka" }[];
  /** Mature (>= day 14) merged findings awaiting Luka's one-tap verdict (ADR 0032 slice 5). */
  verdictDue?: VerdictCandidate[];
  /** Cohort K14 yield and cost summary when outcome data exists. */
  cohort?: AutoRunDigestCohort;
}

export interface AutoRunDigestOutcomes {
  verdictCandidates(now: Date, opts?: { onlyMature?: boolean; limit?: number }): VerdictCandidate[];
  cohortSummary(now: Date): AutoRunCohortSummary;
}

/** The ledger's last 24 hours plus mature day-14 verdict prompts as plain data for the brief. */
export function autoRunDigest(
  ledger: {
    runs(): { slot: number; status: AutoRunDigestRun["status"]; title?: string; reasons?: string[]; prUrl?: string; startedAt: string; dryRun?: boolean; revert?: { status: string } }[];
    pausedUntil(slot: number): Date | null;
    pauseReason(slot: number): "quota" | "luka" | null;
  },
  now: Date,
  outcomes?: AutoRunDigestOutcomes
): AutoRunDigest {
  const since = now.getTime() - DAY_MS;
  const runs = ledger
    .runs()
    .filter((r) => Date.parse(r.startedAt) >= since && !r.dryRun)
    .map((r) => ({
      slot: r.slot,
      status: r.status,
      ...(r.title ? { title: r.title } : {}),
      ...(r.reasons?.[0] ? { reason: r.reasons[0] } : {}),
      ...(r.prUrl ? { prUrl: r.prUrl } : {}),
      startedAt: r.startedAt,
      ...(r.revert?.status === "merged" ? { reverted: true } : {})
    }));
  const paused = [1, 2, 3].flatMap((slot) => {
    const until = ledger.pausedUntil(slot);
    return until ? [{ slot, until: until.toISOString(), reason: ledger.pauseReason(slot) ?? "quota" }] : [];
  });
  if (!outcomes) return { runs, paused };
  const verdictDue = outcomes.verdictCandidates(now, { onlyMature: true, limit: 10 });
  const summary = outcomes.cohortSummary(now);
  const hasOutcomes =
    summary.k14.confirmed + summary.k14.pendingCensored + summary.k14.unknownMature + summary.k14.revertedOrDisliked > 0 ||
    summary.slots.requested > 0;
  return {
    runs,
    paused,
    ...(verdictDue.length ? { verdictDue } : {}),
    ...(hasOutcomes
      ? {
          cohort: {
            confirmedK14: summary.k14.confirmed,
            pendingCensored: summary.k14.pendingCensored,
            unknownMature: summary.k14.unknownMature,
            revertedOrDisliked: summary.k14.revertedOrDisliked,
            activeOwnerMinutes: summary.costs.activeOwnerMinutes,
            qgKnownPoints: summary.costs.qgKnownPoints,
            qgStatus: summary.costs.qgStatus,
            qcKnownPoints: summary.costs.qcKnownPoints,
            qcStatus: summary.costs.qcStatus
          }
        }
      : {})
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

const AUTO_RUN_WORDS: Record<AutoRunDigestRun["status"], { mark: ObservationStatus; word: string }> = {
  merged: { mark: "ok", word: "merged" },
  ready: { mark: "warn", word: "waiting for you" },
  held: { mark: "info", word: "held" },
  failed: { mark: "fail", word: "failed" },
  stopped: { mark: "info", word: "stopped" },
  running: { mark: "info", word: "still running" }
};

function autoRunLines(digest: AutoRunDigest): { lines: string[]; level: ObservationStatus; summary: string | null } {
  const lines: string[] = [];
  const levels: ObservationStatus[] = [];
  const sorted = [...digest.runs].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  for (const r of sorted) {
    const w = AUTO_RUN_WORDS[r.status];
    levels.push(w.mark);
    const pr = r.prUrl?.match(/\/pull\/(\d+)/)?.[1];
    const what = r.title ? plain(r.title) : "no topic";
    const why = r.status === "merged" ? "" : r.reason ? `: ${plain(r.reason).slice(0, 160)}` : "";
    lines.push(`${MARK[w.mark]} A${r.slot} ${w.word}${r.reverted ? " (reverted)" : ""}: ${what}${why}${pr ? ` (PR #${pr})` : ""}`);
  }
  for (const p of digest.paused) {
    levels.push("warn");
    lines.push(`! A${p.slot} paused until ${p.until.slice(0, 16).replace("T", " ")}${p.reason === "quota" ? " (Google pushed back)" : " (by you)"}`);
  }
  const verdictDue = digest.verdictDue ?? [];
  for (const v of verdictDue) {
    levels.push("warn");
    const pr = v.prUrl?.match(/\/pull\/(\d+)/)?.[1];
    const seen = v.exposures > 0 ? `, seen ${v.exposures}x` : ", not seen yet";
    lines.push(`! Day-14 verdict for ${v.label}: ${plain(v.title)} (merged ${v.ageDays} d ago${seen}${pr ? `, PR #${pr}` : ""}).`);
  }
  if (digest.cohort) {
    const c = digest.cohort;
    lines.push(
      `· Cohort K14: ${c.confirmedK14} kept & noticed, ${c.pendingCensored} pending day-14, ${c.unknownMature} unrated at maturity, ${c.revertedOrDisliked} reverted/disliked.`
    );
  }
  if (lines.length === 0) return { lines: ["No auto-runs in the last 24 hours."], level: "info", summary: null };
  const count = (s: AutoRunDigestRun["status"]) => digest.runs.filter((r) => r.status === s).length;
  const parts = [
    count("merged") ? `${count("merged")} merged` : "",
    count("ready") ? `${count("ready")} waiting for you` : "",
    count("failed") ? `${count("failed")} failed` : "",
    verdictDue.length ? `${verdictDue.length} day-14 check${verdictDue.length === 1 ? "" : "s"}` : ""
  ].filter(Boolean);
  return { lines, level: worstLevel(levels), summary: parts.length ? `Auto-runs: ${parts.join(", ")}` : null };
}

export interface BriefSection {
  id: "project" | "update" | "dispatches" | "autoruns" | "prs" | "ci" | "shadow" | "quota" | "decisions" | "machine" | "errors";
  title: string;
  level: ObservationStatus;
  lines: string[];
  /** A `project` section's project, and the hub path of its screenshot. */
  projectId?: string;
  image?: string;
  /** An `update` section Luka can undo with one tap: the commit that is running because of it. */
  rollback?: string;
}

export interface MorningBrief {
  date: string;
  headline: string;
  level: ObservationStatus;
  sections: BriefSection[];
  markdown: string;
  /** Short lines for the phone push body. */
  pushLines: string[];
  /** The project the push opens and shows, when one has proposals waiting. */
  pushProject?: { id: string; name: string; imagePath?: string };
}

const MARK: Record<ObservationStatus, string> = { ok: "✓", info: "·", warn: "!", fail: "✗" };

/** Local calendar date YYYY-MM-DD of `d` on this machine. */
export function localDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function formatDuration(ms: number): string {
  const mins = Math.round(Math.abs(ms) / 60_000);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 48) return m ? `${h} h ${m} min` : `${h} h`;
  return `${Math.round(h / 24)} d`;
}

function ago(iso: string | null | undefined, now: number): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return "at an unknown time";
  return `${formatDuration(now - Date.parse(iso))} ago`;
}

function pct(w: QuotaWindow | null | undefined): string {
  return w ? `${Math.round(w.usedFraction * 100)}%` : "n/a";
}

function resets(w: QuotaWindow | null | undefined, now: number): string {
  if (!w?.resetsAt) return "";
  const ms = Date.parse(w.resetsAt) - now;
  return ms > 0 ? ` (resets in ${formatDuration(ms)})` : "";
}

/** One plain line for third-party text (PR titles, workflow names): no newlines or angle brackets. */
export function plain(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[<>]/g, "").trim();
}

/**
 * Escapes a brief line for Markdown, so third-party text can't become a link, an
 * image (no remote images, ADR 0024 decision 10) or formatting.
 */
export function mdEscape(line: string): string {
  // Escaping `[` already stops links and images; lines never start a heading, and
  // intraword `_` (HUB_GITHUB_READ_TOKEN) is not emphasis in CommonMark.
  return line.replace(/([\\[\]`*|])/g, "\\$1");
}

function prLine(pr: PrStatus): string {
  const checks =
    pr.checks === "failing"
      ? `checks failing (${pr.failedChecks.join(", ")})`
      : pr.checks === "passing"
        ? "checks green"
        : pr.checks === "running"
          ? "checks running"
          : "no checks";
  const kind = pr.draft ? "draft" : "ready for review";
  return `${pr.repo}#${pr.number} ${plain(pr.title)}: ${kind}, ${checks}`;
}

function prLevel(pr: PrStatus): ObservationStatus {
  if (pr.checks === "failing") return "fail";
  if (pr.checks === "running") return "info";
  return pr.draft ? "info" : "warn";
}

/** "Mali Ritam: 2 new", or what is still waiting when nothing is new. */
function projectHeadline(p: ProjectDigest): string | null {
  if (p.newCount) return `${p.name}: ${p.newCount} new`;
  return p.waiting ? `${p.name}: ${p.waiting} waiting` : null;
}

function projectSection(p: ProjectDigest, now: number): BriefSection {
  const lines: string[] = [];
  const levels: ObservationStatus[] = [];
  if (p.waiting) {
    levels.push("warn");
    lines.push(`! ${p.newCount} new, ${p.waiting} waiting for Go, Later or Never.`);
    for (const title of p.titles) lines.push(`· ${plain(title)}`);
    if (p.waiting > p.titles.length) lines.push(`· and ${p.waiting - p.titles.length} more.`);
  }
  if (!p.sweep) {
    levels.push("info");
    lines.push("· No sweep has run yet.");
  } else if (p.sweep.status === "failed") {
    levels.push("fail");
    lines.push(`✗ The last sweep failed ${ago(p.sweep.at, now)}: ${plain(p.sweep.reason ?? "no reason recorded").slice(0, 200)}`);
  } else {
    const on = p.sweep.sha ? ` of ${p.sweep.sha.slice(0, 7)}` : "";
    if (p.sweep.status === "running") lines.push(`· A sweep${on} is running.`);
    else lines.push(`${p.waiting ? "·" : "✓"} Swept main${on} ${ago(p.sweep.at, now)}${p.waiting ? "." : ": nothing to propose."}`);
    levels.push(p.waiting ? "warn" : "ok");
  }
  return {
    id: "project",
    title: p.name,
    level: worstLevel(levels),
    lines,
    projectId: p.id,
    ...(p.shot ? { image: shotUrl(p.id, p.shot) } : {})
  };
}

/** The hub's own update (ADR 0046): what changed, or why it was taken back. */
function updateSection(r: UpdateReceipt): BriefSection {
  const to = r.to.slice(0, 7);
  const from = r.from.slice(0, 7);
  const reason = plain(r.reason ?? "no reason recorded").slice(0, 300);
  const base = { id: "update" as const, title: "Hub update" };
  if (r.status === "rollback-failed") return { ...base, level: "fail", lines: [`✗ ${reason}`] };
  if (r.status === "rolled-back") return { ...base, level: "fail", lines: [`✗ Rolled back to ${from}. ${reason}`] };
  if (r.status === "failed") {
    const what = r.kind === "update" ? "The update" : "The rollback";
    return { ...base, level: "fail", lines: [`✗ ${what} to ${to} failed: ${reason}`, `· The hub still runs ${from}.`] };
  }
  if (r.kind === "rollback") return { ...base, level: "info", lines: [`· You rolled the hub back to ${to}. It will not take that update again by itself.`] };
  const count = r.changes.length;
  return {
    ...base,
    level: "ok",
    lines: [
      `✓ Updated${r.auto ? " overnight" : ""} to ${to}: ${count}${count >= 12 ? "+" : ""} change${count === 1 ? "" : "s"}.`,
      ...r.changes.slice(0, 5).map((c) => `· ${plain(c.subject)}${c.pr ? ` (#${c.pr})` : ""}`),
      ...(count > 5 ? [`· and ${count - 5} more.`] : []),
      ...(r.native.mac || r.native.ios ? [`· The ${[r.native.mac ? "Mac" : "", r.native.ios ? "iPhone" : ""].filter(Boolean).join(" and ")} app changed too and needs its own rebuild.`] : [])
    ],
    rollback: r.to
  };
}

export function buildMorningBrief(snap: WatchSnapshot, date: string): MorningBrief {
  const now = Date.parse(snap.collectedAt);
  const sections: BriefSection[] = [];

  // 0. The projects the hub improves (ADR 0046): what Luka can act on comes first.
  const projects = snap.projects ?? [];
  for (const p of projects) sections.push(projectSection(p, now));
  if (snap.update) sections.push(updateSection(snap.update));

  // 1. Overnight dispatches: none until Phase 4.
  sections.push({
    id: "dispatches",
    title: "Overnight dispatches",
    level: "info",
    lines: ["None. The dispatcher arrives in Phase 2 (shadow) and Phase 4 (runs)."]
  });

  // 1b. Autonomous runs (ADR 0027): what the three accounts did since yesterday.
  const auto = snap.autoRuns ? autoRunLines(snap.autoRuns) : null;
  if (auto) sections.push({ id: "autoruns", title: "Auto-runs", level: auto.level, lines: auto.lines });

  // 2. Pull requests and their checks.
  const prLines: string[] = [];
  let prSectionLevel: ObservationStatus = "ok";
  if (!snap.githubConfigured) {
    prLines.push("Not checked: HUB_GITHUB_READ_TOKEN is not set.");
    prSectionLevel = "info";
  } else {
    const open = [...snap.openPrs].sort((a, b) => a.repo.localeCompare(b.repo) || a.number - b.number);
    for (const pr of open) prLines.push(`${MARK[prLevel(pr)]} ${prLine(pr)}`);
    if (open.length === 0) prLines.push("No open pull requests.");
    for (const pr of snap.mergedPrs) prLines.push(`✓ merged ${ago(pr.mergedAt, now)}: ${pr.repo}#${pr.number} ${plain(pr.title)}`);
    prSectionLevel = worstLevel(open.map(prLevel));
  }
  sections.push({ id: "prs", title: "Pull requests", level: prSectionLevel, lines: prLines });

  // 3. CI on the default branch.
  const ciLines: string[] = [];
  if (!snap.githubConfigured) {
    ciLines.push("Not checked: HUB_GITHUB_READ_TOKEN is not set.");
  } else if (snap.ci.length === 0) {
    ciLines.push("No workflow runs found on main.");
  } else {
    for (const run of snap.ci) {
      const result = run.status === "completed" ? (run.conclusion ?? "done") : run.status.replace(/_/g, " ");
      ciLines.push(`${MARK[run.level]} ${run.repo} ${run.branch} · ${plain(run.workflow)}: ${result}, ${ago(run.updatedAt, now)}`);
    }
  }
  const ciRed = snap.ci.filter((r) => r.level === "fail");
  sections.push({
    id: "ci",
    title: "CI on main",
    level: snap.githubConfigured ? worstLevel(snap.ci.map((r) => r.level)) : "info",
    lines: ciLines
  });

  // 4. Shadow picks: Phase 2.
  sections.push({ id: "shadow", title: "Shadow picks waiting for a tap", level: "info", lines: ["None yet (Phase 2)."] });

  // 5. Quota.
  const q = snap.quota;
  const quotaLines: string[] = [];
  if (q.claude) {
    quotaLines.push(
      `Claude: 5-hour ${pct(q.claude.fiveHour)}${resets(q.claude.fiveHour, now)}, weekly ${pct(q.claude.week)}${resets(q.claude.week, now)}. Read ${ago(q.claude.observedAt, now)} from ${q.claude.source === "statusline" ? "the status line" : "the hub's last run"}${q.claude.stale ? " (stale)" : ""}.`
    );
  } else {
    quotaLines.push("Claude: no reading yet. Add the statusLine script or run one Claude turn in the hub.");
  }
  if (q.antigravity) {
    const a = q.antigravity;
    const worst = a.worst ? `${a.worst.group} ${a.worst.window.window === "5h" ? "5-hour" : "weekly"} ${pct(a.worst.window)}` : "no windows";
    quotaLines.push(`Antigravity (${a.account}): ${a.signedOut ? "signed out" : worst}. Read ${ago(a.observedAt, now)}${a.stale ? " (stale)" : ""}.`);
  } else {
    quotaLines.push("Antigravity: no cached reading (the hub reads it when the accounts panel opens).");
  }
  quotaLines.push(q.gate.open ? "Dispatch gate: open." : `Dispatch gate: closed (${q.gate.reasons.join("; ")}).`);
  sections.push({ id: "quota", title: "Quota", level: q.gate.open ? "ok" : "warn", lines: quotaLines });

  // 6. Decisions waiting on Luka.
  const decisionLines: string[] = [];
  for (const d of snap.stateDrift) {
    const prs = d.prs.map((p) => `${p.repo}#${p.number}`).join(", ");
    decisionLines.push(`! STATE.md In flight, but ${prs} merged: move to Done? "${plain(d.text)}"`);
  }
  for (const run of ciRed) decisionLines.push(`✗ Red CI on ${run.repo} ${run.branch}: ${plain(run.workflow)}. Fix or re-run?`);
  for (const pr of snap.openPrs.filter((p) => !p.draft && p.checks === "passing")) {
    decisionLines.push(`! ${pr.repo}#${pr.number} is green and ready: review and merge?`);
  }
  if (snap.pendingReviewItems) decisionLines.push(`! ${snap.pendingReviewItems} hub review item(s) (decisions, ideas, lessons) waiting.`);
  const projectDecisions = projects
    .filter((p) => p.waiting)
    .map((p) => `! ${p.name}: ${p.waiting} proposal${p.waiting === 1 ? "" : "s"} waiting for Go, Later or Never.`);
  decisionLines.push(...projectDecisions);
  if (decisionLines.length === 0) decisionLines.push("Nothing waiting.");
  sections.push({
    id: "decisions",
    title: "Waiting on you",
    level: ciRed.length > 0 ? "fail" : decisionLines[0] === "Nothing waiting." ? "ok" : "warn",
    lines: decisionLines
  });

  // 7. The machine.
  const machineLines: string[] = [];
  if (snap.system) {
    const s = snap.system;
    if (s.disk) {
      machineLines.push(
        `${MARK[s.disk.level]} Disk: ${(s.disk.freeBytes / 1024 ** 3).toFixed(0)} GB free of ${(s.disk.totalBytes / 1024 ** 3).toFixed(0)} GB.`
      );
    }
    machineLines.push(
      `${MARK[s.memory.level]} Memory pressure: ${s.memory.pressure}${s.memory.swapUsedMb !== null ? `, swap ${s.memory.swapUsedMb} MB used` : ""}.`
    );
  } else {
    machineLines.push("Not checked.");
  }
  sections.push({ id: "machine", title: "Machine", level: snap.system?.level ?? "info", lines: machineLines });

  if (snap.errors.length > 0) {
    sections.push({
      id: "errors",
      title: "Could not check",
      level: "warn",
      lines: snap.errors.map((e) => `${e.collector}: ${plain(e.message).slice(0, 200)}`)
    });
  }

  const level = worstLevel(sections.map((s) => s.level));
  const waiting = sections.find((s) => s.id === "decisions")!;
  const waitingCount = waiting.lines[0] === "Nothing waiting." ? 0 : waiting.lines.length;
  const headlineParts = [
    ...projects.filter((p) => p.newCount).map((p) => `${p.name}: ${p.newCount} new`),
    ...(snap.update && snap.update.status !== "ok" ? ["Hub update failed"] : []),
    waitingCount ? `${waitingCount} thing${waitingCount === 1 ? "" : "s"} waiting on you` : "Nothing waiting on you",
    !snap.githubConfigured ? "GitHub not checked" : ciRed.length ? `CI red (${ciRed.length})` : "CI green",
    q.claude?.week ? `Claude week ${pct(q.claude.week)}` : "no Claude reading"
  ];
  const headline = headlineParts.join(" · ");

  const md: string[] = [`# Morning brief, ${date}`, "", `**${mdEscape(headline)}**`, ""];
  for (const s of sections) {
    md.push(`## ${s.title}`, "");
    for (const line of s.lines) md.push(`- ${mdEscape(line)}`);
    md.push("");
  }
  md.push(`_Collected ${snap.collectedAt} from ${snap.repos.join(", ") || "no repos"}. Scripts only, no LLM (ADR 0024 Phase 1)._`, "");

  const pushLines = [
    ...projects.flatMap((p) => projectHeadline(p) ?? []),
    ...(snap.update?.status === "ok" && snap.update.kind === "update" ? [`Hub updated: ${snap.update.changes.length} change${snap.update.changes.length === 1 ? "" : "s"}`] : []),
    ...(auto?.summary ? [auto.summary] : []),
    ...waiting.lines.filter((l) => l !== "Nothing waiting." && !projectDecisions.includes(l)).slice(0, 3),
    ...(q.gate.open ? [] : [`Gate closed: ${q.gate.reasons[0]}`])
  ];
  const news = projects.find((p) => p.newCount) ?? projects.find((p) => p.waiting);

  return {
    date,
    headline,
    level,
    sections,
    markdown: md.join("\n"),
    pushLines,
    ...(news ? { pushProject: { id: news.id, name: news.name, ...(news.shot ? { imagePath: shotUrl(news.id, news.shot) } : {}) } } : {})
  };
}

/** The outbox copy, with Luka's verdict appended once he gives one. */
export function briefOutboxMarkdown(
  markdown: string,
  verdict?: { status: string; reason?: string | null; at?: string | null; edited?: boolean }
): string {
  if (!verdict || verdict.status === "pending") return markdown;
  const lines = [markdown.trimEnd(), "", "---", "", `Verdict: **${verdict.status}**${verdict.at ? ` at ${verdict.at}` : ""}${verdict.edited ? " (edited by Luka)" : ""}.`];
  if (verdict.reason) lines.push(`Reason: ${mdEscape(plain(verdict.reason))}`);
  return `${lines.join("\n")}\n`;
}
