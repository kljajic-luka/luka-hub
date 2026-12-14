import { CODEX_DEFAULT_MODEL } from "@luka-ai-hub/core";
import type { AutoRunWaitingView } from "./dispatcher.js";
import { END_RULES, modelLabel, type AutoRunEndKind, type RunAgentView } from "./endings.js";
import { dropLooseEnd, jobTitle, SHORT_TITLE_MAX, type Finding, type JobPick } from "./findings.js";
import { AUTO_RUN_EFFORT, AUTO_RUN_MODEL } from "./guardrails.js";
import type { AutoRunPhase } from "./ledger.js";

/**
 * The card (ADR 0065, look B): everything the app draws under the Auto-runs pill, decided
 * here. The app never works a line out from a run's status, phase or reasons; it draws this
 * value, formats the clock times and counts the minutes.
 *
 * Never in any text of it (`cardText`): finding numbers, A1 or A3, emails, tokens, budgets,
 * diff sizes, file counts, commit ids, PR numbers, seats, the cap. They are behind Details.
 */

/** Build, Check, Merge: where the seven internal phases sit. */
export type GlanceStep = 0 | 1 | 2;

export interface GlanceJob {
  key: string;
  /** At most 40 characters. */
  title: string;
  /** The job's own thread; a tap opens it. */
  threadId?: string;
  agent?: RunAgentView;
}

export interface GlanceRunning extends GlanceJob {
  runId: string;
  startedAt: string;
  /** One line on what it does now. */
  now: string;
  step: GlanceStep;
  /** "Building", "Check", "Merge": the word under each step. */
  steps: [string, string, string];
}

export type GlanceAction = "fix" | "answer" | "look" | "add-detail" | "try-again" | "still-happens";

export interface GlanceNeed extends GlanceJob {
  /** One line why. */
  why: string;
  action: GlanceAction;
  /** The word on its one button. */
  label: string;
  /** The job, for Try again. */
  jobId?: number;
  /** Its last run, for Fix. */
  runId?: string;
}

export interface GlanceDone extends GlanceJob {
  at: string;
  /** "Stopped", "Undone": a job that ended without a fix says how. Fixed lines have none. */
  word?: string;
}

export interface GlanceDay {
  day: "today" | "yesterday";
  /** "3 fixed today". */
  label: string;
  jobs: GlanceDone[];
}

export interface GlancePickOption {
  agent: JobPick["agent"];
  /** "Claude", "Gemini", "Codex". */
  name: string;
  models: { id: string; label: string }[];
  defaultModel: string;
  defaultEffort: NonNullable<JobPick["effort"]>;
}

export interface AutoRunGlance {
  pill: { state: "needs-you" | "building" | "paused" | "fixed" | "idle"; label: string; short: string };
  /** With a running job the first of `running` is the top; otherwise this calm block is. */
  calm: { title: string; sub: string; button?: "resume" | "sign-in" } | null;
  paused: boolean;
  running: GlanceRunning[];
  /** More jobs running than the lines above show: "2 more building". */
  moreRunning: number;
  /** Jobs that have not started yet, the next one first. */
  waiting: GlanceJob[];
  moreWaiting: number;
  needsYou: GlanceNeed[];
  /** How many more wait for Luka; "N more need you" unfolds `otherNeeds` in place. */
  moreNeedYou: number;
  otherNeeds: GlanceNeed[];
  /** What the hub found itself and Luka has not accepted (decision 13): one line, one Fix. */
  found: number;
  days: GlanceDay[];
  picks: GlancePickOption[];
}

/** A run as the card needs it. `AutoRunView` fits. */
export interface GlanceRun {
  id: string;
  status: string;
  phase?: AutoRunPhase;
  startedAt: string;
  finishedAt?: string;
  dryRun?: boolean;
  title?: string;
  line?: string;
  jobTitle?: string;
  threadId?: string;
  finding?: { id: number; title: string };
  agent: RunAgentView;
  end: { kind: AutoRunEndKind; sentence: string; group: "fixed" | "needs-you" | "again" | "quiet"; action?: string } | null;
  now?: { text: string; source: "narrator" | "step" | "phase" };
  queuePosition?: number;
  revert?: { status: string };
}

export interface GlanceInput {
  runs: GlanceRun[];
  /** Jobs that wait for Luka (`needs-luka`), newest first. */
  needsLuka: Finding[];
  /** Queued jobs that start by themselves, in the order they start. */
  queued: Finding[];
  queuedTotal: number;
  /** QA-kit finds nobody accepted. */
  found: number;
  paused: boolean;
  waiting: AutoRunWaitingView | null;
  /** The thread of a job's last run. */
  threadOf(job: Finding): string | undefined;
  /** The day a moment belongs to, on Luka's clock. */
  dayOf(iso: string): "today" | "yesterday" | "earlier";
}

export const GLANCE_MAX_NEEDS = 2;
export const GLANCE_MAX_WAITING = 2;
/** The card at rest (ADR 0065): never more words or things to press than this. */
export const GLANCE_MAX_WORDS = 60;
export const GLANCE_MAX_PRESS = 8;
/** What one line of the card holds before it would be cut on screen. */
const LINE_CHARS = 56;
const LINE_WORDS = 12;

export const STEP_OF: Record<AutoRunPhase, GlanceStep> = {
  preparing: 0,
  building: 0,
  checking: 1,
  publishing: 1,
  "waiting-ci": 1,
  reviewing: 1,
  merging: 2
};

export const STEP_WORDS: Record<GlanceStep, [string, string, string]> = {
  0: ["Building", "Check", "Merge"],
  1: ["Built", "Checking", "Merge"],
  2: ["Built", "Checked", "Merging"]
};

/** What a phase reads as when the agent itself says nothing: no PR number, no place in a queue. */
const PHASE_NOW: Record<AutoRunPhase, string> = {
  preparing: "Getting ready",
  building: "Starting the agent",
  checking: "Running the checks",
  publishing: "Opening the pull request",
  "waiting-ci": "Waiting for the checks on GitHub",
  reviewing: "A second model reviews the change",
  merging: "Merging"
};

export const ACTION_LABEL: Record<GlanceAction, string> = {
  fix: "Fix",
  answer: "Answer",
  look: "Look",
  "add-detail": "Add detail",
  "try-again": "Try again",
  "still-happens": "Still happens"
};

const QUIET_WORD: Partial<Record<AutoRunEndKind, string>> = {
  stopped: "Stopped",
  closed: "Closed",
  "handed-over": "In a thread",
  undone: "Undone",
  "dry-run": "Dry run"
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const waitingLine = (n: number) => (n === 0 ? "Nothing is waiting" : n === 1 ? "1 job is waiting" : `${n} jobs are waiting`);

/**
 * Takes out what never belongs on the card: PR and finding numbers, seat names, emails and
 * commit ids. The endings are written without them; this holds for an agent's own words too.
 */
export function cardText(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/\S+@\S+\.\S+/g, "")
    .replace(/\s*\((?:PR\s*)?#\d+\)/gi, "")
    .replace(/\b(?:PR|pull request)\s*#\d+/gi, "the pull request")
    .replace(/\s+(?:in|as|by)\s+#\d+/gi, "")
    .replace(/#\d+/g, "")
    .replace(/\bF\d+\b:?\s*/g, "")
    .replace(/\bA[1-3]\b/g, "Gemini")
    .replace(/\b[0-9a-f]{7,40}\b/g, (m) => (/[a-f]/.test(m) && /\d/.test(m) ? "" : m))
    .replace(/\s*\([\s#,;]*\)/g, "")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Cuts at a whole word and says so with "…". */
function cutWords(text: string, words: number, chars = LINE_CHARS): string {
  const kept: string[] = [];
  for (const w of text.split(" ")) {
    if (kept.length >= words || [...kept, w].join(" ").length > chars - 1) break;
    kept.push(w);
  }
  const cut = kept.join(" ").replace(/[\s,;:.(-]+$/u, "");
  return cut.length < text.length ? `${cut || text.slice(0, chars - 1)}…` : text;
}

/**
 * One line without the full stop the pictures do not have. A line that would not fit keeps
 * its first whole sentence or clause when that says enough ("The fix is in the auto-runner
 * itself"); a question, or a line with no such break, is cut at a word.
 */
function line(raw: string, max = LINE_CHARS): string {
  const bare = cardText(raw).replace(/[.…]+$/u, "").trim();
  const fits = (t: string) => t.length <= max && t.split(" ").length <= LINE_WORDS;
  if (fits(bare)) return bare;
  if (!bare.endsWith("?")) {
    const sentence = bare.split(/(?<=[.!?])\s+/u)[0].replace(/[.…]+$/u, "");
    const clause = sentence.split(/[,;:]\s+/u)[0];
    for (const part of [sentence, clause]) if (fits(part) && part.split(" ").length >= 3) return part;
  }
  return cutWords(bare, LINE_WORDS, max);
}

/** "fix(web): keep the draft" as "Keep the draft", at most 40 characters at a word. */
function plainTitle(raw: string): string {
  const text = cardText(raw.replace(/^[a-z]+(?:\([^)]*\))?!?:\s*/i, ""));
  const cut = text.length > SHORT_TITLE_MAX ? text.slice(0, SHORT_TITLE_MAX + 1).replace(/\s+\S*$/u, "") || text.slice(0, SHORT_TITLE_MAX) : text;
  const whole = dropLooseEnd(cut);
  return whole.charAt(0).toUpperCase() + whole.slice(1);
}

export function runTitle(run: GlanceRun): string {
  return plainTitle(run.jobTitle ?? run.finding?.title ?? run.title ?? "A job");
}

/**
 * A shell command in plain words. The raw one opens with a folder or a shell wrapper and is cut
 * before it says anything ("Running cd…"); the command itself is in the conversation.
 */
function plainStep(text: string): string {
  const ran = /^Running\s+([\s\S]+)$/.exec(text.trim());
  if (!ran) return text;
  const command = ran[1]
    .replace(/^\S*\b(?:zsh|bash|sh)\s+-l?c\s+["']?/, "")
    .replace(/^(?:cd\s+\S+\s*(?:&&|;)\s*)+/, "");
  if (/\bvitest\b|\bnpm (?:run )?test\b/.test(command)) return "Running the tests";
  if (/\btsc\b|\beslint\b|\bnpm run (?:typecheck|lint|build)\b/.test(command)) return "Checking that it builds";
  if (/^git (?:add|commit)\b/.test(command)) return "Saving the change";
  if (/^(?:rg|grep|sed -n|cat|head|tail|ls|find|wc|git (?:log|show|grep|diff|status|blame))\b/.test(command)) return "Reading the code";
  return "Running a command";
}

export function nowLine(run: GlanceRun): string {
  const phase = run.phase ?? "preparing";
  if (phase === "publishing" && run.queuePosition && run.queuePosition > 1) return "Next in line to merge";
  if (run.now && run.now.source !== "phase" && run.now.text.trim()) return line(plainStep(run.now.text)) || PHASE_NOW[phase];
  return PHASE_NOW[phase];
}

const jobKey = (run: GlanceRun) => (run.finding ? `job-${run.finding.id}` : `run-${run.id}`);

/** The agents a job can be picked for, with what Auto would use on each. */
export const GLANCE_PICKS: GlancePickOption[] = [
  {
    agent: "claude",
    name: "Claude",
    models: [
      { id: "sonnet", label: modelLabel("claude", "sonnet") },
      { id: "opus", label: modelLabel("claude", "opus") }
    ],
    defaultModel: "sonnet",
    defaultEffort: "high"
  },
  {
    agent: "antigravity",
    name: "Gemini",
    models: [{ id: AUTO_RUN_MODEL, label: modelLabel("antigravity", AUTO_RUN_MODEL).replace(/^Gemini\s+/, "") }],
    defaultModel: AUTO_RUN_MODEL,
    defaultEffort: AUTO_RUN_EFFORT
  },
  { agent: "codex", name: "Codex", models: [{ id: CODEX_DEFAULT_MODEL, label: "Default" }], defaultModel: CODEX_DEFAULT_MODEL, defaultEffort: "high" }
];

export function buildGlance(input: GlanceInput): AutoRunGlance {
  const live = input.runs.filter((r) => r.status === "running");
  // The first job stays on top until it ends, so nothing jumps.
  const running = [...live]
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((r): GlanceRunning => {
      const step = STEP_OF[r.phase ?? "preparing"];
      return {
        key: jobKey(r),
        runId: r.id,
        title: runTitle(r),
        ...(r.threadId ? { threadId: r.threadId } : {}),
        agent: r.agent,
        startedAt: r.startedAt,
        now: nowLine(r),
        step,
        steps: STEP_WORDS[step]
      };
    });
  const liveJobs = new Set(live.map(jobKey));

  // Needs you: the job says so, not one of its tries, so it stays until Luka has dealt with it.
  const needs: GlanceNeed[] = [];
  for (const f of input.needsLuka) {
    const rule = f.end ? END_RULES[f.end] : null;
    if (rule && rule.group !== "needs-you") continue; // Stopped and closed are his own calls: a quiet line.
    if (liveJobs.has(`job-${f.id}`)) continue;
    const threadId = input.threadOf(f);
    // A job that waits before it ever ran has no page to look at: its one answer is to let it start.
    const action = (rule?.action ?? (threadId ? "look" : "try-again")) as GlanceAction;
    needs.push({
      key: `job-${f.id}`,
      jobId: f.id,
      title: plainTitle(jobTitle(f)),
      ...(threadId ? { threadId } : {}),
      why: line(f.outcome ?? "") || "It waits for you",
      action,
      label: rule || threadId ? ACTION_LABEL[action] : "Start",
      ...(f.lastRunId ? { runId: f.lastRunId } : {})
    });
  }
  // A run from before jobs existed that still waits for a look.
  for (const r of input.runs) {
    if (r.finding || r.dryRun || r.status === "running" || r.end?.group !== "needs-you") continue;
    const action = (r.end.action ?? "look") as GlanceAction;
    needs.push({ key: jobKey(r), title: runTitle(r), ...(r.threadId ? { threadId: r.threadId } : {}), why: line(r.end.sentence), action, label: ACTION_LABEL[action], runId: r.id });
  }
  const needsJobs = new Set(needs.map((n) => n.key));

  const waiting = input.queued
    .filter((f) => !liveJobs.has(`job-${f.id}`))
    .map((f): GlanceJob => ({ key: `job-${f.id}`, title: plainTitle(jobTitle(f)) }));
  const waitingTotal = Math.max(waiting.length, input.queuedTotal - (input.queued.length - waiting.length));

  // A day: one line per job, by how its last run that day ended. Tries the hub repeats by itself are not news.
  const days: GlanceDay[] = [];
  for (const day of ["today", "yesterday"] as const) {
    const last = new Map<string, GlanceRun>();
    for (const r of input.runs) {
      if (r.status === "running" || !r.end || input.dayOf(r.finishedAt ?? r.startedAt) !== day) continue;
      const key = jobKey(r);
      const seen = last.get(key);
      if (!seen || (r.finishedAt ?? r.startedAt) > (seen.finishedAt ?? seen.startedAt)) last.set(key, r);
    }
    const jobs: GlanceDone[] = [];
    for (const [key, r] of last) {
      const end = r.end!;
      const word = QUIET_WORD[end.kind];
      if (end.group !== "fixed" && !word) continue;
      if (liveJobs.has(key) || needsJobs.has(key)) continue;
      if (r.dryRun && end.kind !== "dry-run") continue;
      jobs.push({
        key: `${key}-${day}`,
        title: end.group === "fixed" && r.line ? line(r.line, 48) : runTitle(r),
        ...(r.threadId ? { threadId: r.threadId } : {}),
        agent: r.agent,
        at: r.finishedAt ?? r.startedAt,
        ...(word ? { word } : {})
      });
    }
    if (jobs.length === 0) continue;
    jobs.sort((a, b) => b.at.localeCompare(a.at));
    const fixed = jobs.filter((j) => !j.word).length;
    days.push({ day, label: fixed > 0 ? `${fixed} fixed ${day}` : day === "today" ? "Today" : "Yesterday", jobs });
  }
  const fixedToday = days.find((d) => d.day === "today")?.jobs.filter((j) => !j.word).length ?? 0;

  const signIn = !input.paused && input.waiting !== null && (input.waiting.kind === "sign-in" || (input.waiting.kind === "picked-wait" && !input.waiting.until && /^Sign in/.test(input.waiting.sentence)));
  let calm: AutoRunGlance["calm"] = null;
  if (running.length === 0) {
    if (input.paused) calm = { title: "Paused", sub: waitingLine(waitingTotal), button: "resume" };
    else if (signIn) calm = { title: line(input.waiting!.sentence), sub: waitingLine(waitingTotal), button: "sign-in" };
    else if (input.waiting && waitingTotal > 0) {
      const w = input.waiting;
      // An account Luka paused by hand is not out of usage; the one Resume of the card lifts it.
      if (w.byLuka) calm = { title: line(w.sentence), sub: `You paused ${w.agent ?? "it"} by hand`, button: "resume" };
      else calm = { title: line(w.sentence), sub: w.kind === "usage" && w.agent ? `${w.agent} is first to have usage again` : waitingLine(waitingTotal) };
    } else if (waitingTotal > 0) calm = { title: "Starting", sub: waitingLine(waitingTotal) };
    else calm = { title: "All quiet", sub: "Add something and it starts by itself" };
  }

  // One state, by weight: needs you, building, paused, fixed, or just the icon.
  const pill: AutoRunGlance["pill"] =
    needs.length > 0 || (signIn && running.length === 0)
      ? { state: "needs-you", label: "Needs you", short: needs.length > 1 ? String(needs.length) : "" }
      : running.length > 0
        ? { state: "building", label: `${running.length} building`, short: String(running.length) }
        : input.paused
          ? { state: "paused", label: "Paused", short: "" }
          : fixedToday > 0
            ? { state: "fixed", label: `${fixedToday} fixed today`, short: String(fixedToday) }
            : { state: "idle", label: "Auto-runs", short: "" };

  return fit({
    pill,
    calm,
    paused: input.paused,
    running,
    moreRunning: 0,
    waiting: waiting.slice(0, GLANCE_MAX_WAITING),
    moreWaiting: Math.max(0, waitingTotal - Math.min(waiting.length, GLANCE_MAX_WAITING)),
    needsYou: needs.slice(0, GLANCE_MAX_NEEDS),
    moreNeedYou: Math.max(0, needs.length - GLANCE_MAX_NEEDS),
    otherNeeds: needs.slice(GLANCE_MAX_NEEDS, GLANCE_MAX_NEEDS + 10),
    found: input.found,
    days,
    picks: GLANCE_PICKS
  });
}

/**
 * Holds the card to its limits in code: at most 60 words and 8 things to press at rest. A
 * busy moment sheds its least important lines first: yesterday, the hub's own finds, the
 * second job that needs Luka (it folds into "N more need you"), other running jobs (they
 * fold into "N more building"), jobs in line, then today. The running job, the first thing
 * that needs Luka and the input always stay.
 */
function fit(g: AutoRunGlance): AutoRunGlance {
  const shed: (() => boolean)[] = [
    () => g.days.length > 1 && Boolean(g.days.pop()),
    () => g.found > 0 && ((g.found = 0), true),
    () => {
      if (g.needsYou.length < 2) return false;
      g.otherNeeds.unshift(g.needsYou.pop() as GlanceNeed);
      g.moreNeedYou += 1;
      return true;
    },
    () => {
      if (g.running.length < 2) return false;
      g.running.pop();
      g.moreRunning += 1;
      return true;
    },
    () => {
      if (g.waiting.length === 0) return false;
      g.waiting.pop();
      g.moreWaiting += 1;
      return true;
    },
    () => g.days.length > 0 && Boolean(g.days.pop())
  ];
  const over = () => glanceWords(g).length > GLANCE_MAX_WORDS || glancePressables(g) > GLANCE_MAX_PRESS;
  for (const step of shed) {
    while (over() && step()) {
      // One line at a time, the least important first.
    }
  }
  // Still too many words: the two sentences that are left get shorter, never the titles.
  for (let words = LINE_WORDS - 1; over() && words >= 2; words -= 1) {
    const [first] = g.running;
    if (first) first.now = cutWords(first.now, words);
    const [need] = g.needsYou;
    if (need) need.why = cutWords(need.why, words);
    if (g.calm) g.calm.sub = cutWords(g.calm.sub, words);
  }
  return g;
}

/** How many things can be pressed at rest: jobs, buttons, Pause, the folded days, the input and its chip. */
export function glancePressables(g: AutoRunGlance): number {
  const top = g.running.length > 0 ? 2 : 1; // the job and Pause; or Resume, Sign in or Pause
  return (
    top +
    Math.max(0, g.running.length - 1) +
    g.needsYou.length * 2 +
    (g.moreNeedYou > 0 ? 1 : 0) +
    (g.found > 0 ? 1 : 0) +
    g.days.length +
    2
  );
}

/** Every word the card would show for this value, for the 60-word limit and the "never on the card" check. */
export function glanceWords(g: AutoRunGlance): string[] {
  const out: string[] = [];
  const add = (...texts: (string | undefined)[]) => {
    for (const t of texts) if (t) out.push(...t.split(/\s+/).filter(Boolean));
  };
  const [first, ...others] = g.running;
  // "12 min" stands in for the clocks the app counts itself.
  if (first) add(first.agent?.model, "12 min", first.title, first.now, ...first.steps);
  else if (g.calm) add(g.calm.title, g.calm.sub, g.calm.button === "resume" ? "Resume" : g.calm.button === "sign-in" ? "Sign in" : undefined);
  for (const r of others) add(r.title, "12 min");
  if (g.moreRunning) add(`${g.moreRunning} more building`);
  g.waiting.forEach((w, i) => add(w.title, i === 0 ? "Next" : undefined));
  if (g.moreWaiting) add(`${g.moreWaiting} more waiting`);
  for (const n of g.needsYou) add(n.title, n.why, n.label);
  if (g.moreNeedYou) add(`${g.moreNeedYou} more need you`);
  if (g.found) add(plural(g.found, "problem found", "problems found"), "Fix");
  for (const d of g.days) add(d.label);
  add("What should be fixed?", "Auto");
  return out;
}
