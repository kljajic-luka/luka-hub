import type { AutoRunWaitingView } from "./dispatcher.js";
import { END_RULES, type AutoRunEndKind, type AutoRunEndView, type RunAgentView } from "./endings.js";
import { findingLabel, type Finding } from "./findings.js";
import { ACTION_LABEL, STEP_OF, STEP_WORDS, cardText, nowLine, runTitle, type GlanceRun, type GlanceStep } from "./glance.js";
import { laneLabel } from "./lanes.js";
import type { AutoRunRecord } from "./ledger.js";
import { compactCount } from "./usage.js";

/**
 * The job page (ADR 0065, slice 4): the result block on top of a run's thread, decided here
 * like the card (`glance.ts`). One sentence, who and how long, before and after, one action.
 * Everything technical is in `details`, one press away. The app draws it, counts minutes and
 * knows nothing about statuses, phases or reasons.
 *
 * Never in the block: finding numbers, seats, emails, tokens, budgets, diff sizes, commit ids
 * and PR numbers. The one exception is "Already fixed in #248" (Luka, 2026-12-14).
 */

export type PageActionId =
  | "stop"
  | "undo"
  | "still-happens"
  | "add-detail"
  | "fix"
  | "open-thread"
  | "answer"
  | "merge"
  | "close"
  | "try-again"
  | "latest"
  | "link";

export interface PageAction {
  id: PageActionId;
  label: string;
  /** The filled button: something waits for Luka. Everything else is quiet. */
  primary?: true;
  /** Asks once, in the same button, with this word. */
  confirm?: string;
  /** Why it cannot be pressed now. */
  blocked?: string;
  threadId?: string;
  url?: string;
}

/** What the mark in front of the line under the sentence is. */
export type PageMark = "check" | "needs-you" | "spin" | "none";

export interface PageDetail {
  label: string;
  value: string;
  url?: string;
}

export interface AutoRunPage {
  runId: string;
  jobId?: number;
  /** The one sentence on top. */
  title: string;
  by: { mark: PageMark; word?: string; agent?: RunAgentView; from?: string; to?: string };
  /** Only while it runs: what it does now, and the three steps. */
  now?: { text: string; step: GlanceStep; steps: [string, string, string] };
  /** One short paragraph: why it needs Luka, or what was proven. */
  text?: string;
  /** Before and after, cropped to what changed (`/api/auto-runs/:id/pictures/:side.png`). */
  pictures?: { before: string; after: string; w: number; h: number; where: string };
  /** With nothing to see: what was tested. */
  tested?: string;
  /** One action; a pull request that waits for Luka has two, Merge and Close. */
  actions: PageAction[];
  /**
   * Where a message from the input goes: to the same conversation, into the job for its next
   * try, or into a new job that follows this one.
   */
  input: { mode: "steer" | "detail" | "follow-up"; placeholder: string };
  details: PageDetail[];
}

/** A run as the page needs it. `AutoRunView` fits. */
export type PageRun = GlanceRun &
  Pick<AutoRunRecord, "slot" | "notice" | "prUrl" | "mergeCommit" | "branch" | "diff" | "proof" | "review" | "usage" | "timing" | "reasons" | "pictures" | "handoff" | "revert" | "repairs" | "model" | "effort"> & {
    live: boolean;
    canStop: boolean;
    canSteer: boolean;
    canRevert: boolean;
    end: AutoRunEndView | null;
  };

export interface PageInput {
  run: PageRun;
  /** The run's job; null when the run never had one or it is gone. */
  job: Finding | null;
  /** Luka's own words. */
  note: string | null;
  /** The thread of a later run on the same job. */
  newer: { threadId?: string } | null;
  waiting: AutoRunWaitingView | null;
}

const ASK = "Ask or change something…";
const prNumber = (url: string | undefined) => url?.match(/\/pull\/(\d+)/)?.[1];
const short = (sha: string | undefined) => (sha ?? "").slice(0, 7);

/** Whole sentences up to `max` characters, else cut at a word. */
function clip(raw: string, max: number): string {
  const text = raw.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  let kept = "";
  for (const s of text.split(/(?<=[.!?])\s+/u)) {
    if (`${kept} ${s}`.trim().length > max) break;
    kept = `${kept} ${s}`.trim();
  }
  if (kept.length >= max * 0.4) return kept;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max * 0.6)).replace(/[\s,;:.(-]+$/u, "")}…`;
}

const stop = (s: string) => (s && !/[.!?…]$/u.test(s) ? `${s}.` : s);
const bare = (s: string) => s.replace(/\.$/u, "");
/** An agent's sentence for the block: no numbers, no ids, a full stop. */
const said = (raw: string | undefined, max = 280) => stop(clip(cardText(raw ?? ""), max));
const join = (...parts: string[]) => parts.filter(Boolean).join(" ");

const DONE_WORD: Partial<Record<AutoRunEndKind, string>> = {
  merged: "Merged",
  stopped: "Stopped",
  closed: "Closed",
  undone: "Undone",
  "handed-over": "In a thread",
  "dry-run": "Dry run",
  superseded: "Replaced"
};

/** The job's own name: its short title, or Luka's first words, which have more room here than on the card. */
function nameOf(run: PageRun, job: Finding | null): string {
  return job && !job.shortTitle ? bare(clip(cardText(job.title), 90)) || runTitle(run) : runTitle(run);
}

/** The result, as a sentence: what is better now, or the job's own name. */
function resultTitle(run: PageRun, job: Finding | null): string {
  return run.line ? bare(clip(cardText(run.line), 90)) : nameOf(run, job);
}

function pictureParts(run: PageRun): Pick<AutoRunPage, "pictures" | "tested"> {
  const p = run.pictures;
  if (p) {
    const url = (side: string) => `/api/auto-runs/${encodeURIComponent(run.id)}/pictures/${side}.png?v=${Date.parse(p.at) || 0}`;
    return { pictures: { before: url("before"), after: url("after"), w: p.w, h: p.h, where: `${p.width < 700 ? "on the phone" : "on the Mac"}, ${p.theme}` } };
  }
  const invariant = said(run.proof?.receipt?.invariant, 180);
  if (!invariant) return {};
  return { tested: join(p === null ? "Nothing changed on screen." : "", `Tested: ${invariant}`) };
}

export function buildPage(i: PageInput): AutoRunPage {
  const { run, job, newer } = i;
  const end = run.end;
  const took = { agent: run.agent, from: run.startedAt, ...(run.finishedAt ? { to: run.finishedAt } : {}) };
  const base = { runId: run.id, ...(job ? { jobId: job.id } : {}), details: pageDetails(i) };
  const followUp = { mode: "follow-up" as const, placeholder: ASK };
  const steer = { mode: "steer" as const, placeholder: ASK };
  const detail = { mode: "detail" as const, placeholder: ASK };

  if (run.status === "running" || !end) {
    const step = STEP_OF[run.phase ?? "preparing"];
    return {
      ...base,
      title: nameOf(run, job),
      by: { mark: "none", agent: run.agent, from: run.startedAt },
      now: { text: nowLine(run), step, steps: STEP_WORDS[step] },
      actions: run.live ? [{ id: "stop", label: "Stop", ...(run.canStop ? {} : { blocked: "Merging: it can't stop in the middle of that" }) }] : [],
      // Too late to change course: what he writes follows as its own job.
      input: run.canSteer ? steer : followUp
    };
  }

  const kind = end.kind;
  const rule = END_RULES[kind];
  const title = rule.group === "fixed" ? resultTitle(run, job) : nameOf(run, job);

  // Another try has the job now: this page is history, and says where it goes on.
  if (newer) {
    return {
      ...base,
      title,
      by: { mark: "none", word: "Tried again since", ...took },
      text: said(end.sentence),
      actions: newer.threadId ? [{ id: "latest", label: "Open the new try", threadId: newer.threadId }] : [],
      input: followUp
    };
  }

  // In line again: the hub goes on by itself, or Luka asked for another try.
  if (job?.status === "queued" && kind !== "merged") {
    const own = rule.group === "again" ? said(end.sentence) : "It starts by itself.";
    return { ...base, title: nameOf(run, job), by: { mark: "spin", word: "In line" }, text: join(own, i.waiting ? said(i.waiting.sentence) : ""), actions: [], input: detail };
  }

  if (kind === "merged") {
    const revert = run.revert?.status;
    const result = { ...base, title, ...pictureParts(run), input: followUp };
    const by = { mark: "check" as const, word: "Merged", ...took };
    if (revert === "running") return { ...result, by: { mark: "spin", word: "Undoing it" }, text: "The change comes out again once the checks pass.", actions: [] };
    if (revert === "ready") {
      const url = run.revert?.prUrl;
      return { ...result, by: { mark: "needs-you", word: "Needs you" }, text: "The undo is ready, but it could not merge by itself.", actions: url ? [{ id: "link", label: "Open it on GitHub", primary: true, url }] : [] };
    }
    return {
      ...result,
      by,
      ...(revert === "failed" ? { text: "The last undo did not go through." } : {}),
      actions: run.canRevert ? [{ id: "undo", label: "Undo", confirm: "Undo it?" }] : []
    };
  }

  if (kind === "already-fixed") {
    // The number is what Luka approved here, and the one place a number is shown.
    const number = end.fixedBy?.startsWith("#") ? end.fixedBy : undefined;
    return {
      ...base,
      title,
      by: { mark: "check", word: number ? `Already fixed in ${number}` : "Already fixed" },
      text: number ? `The test for it failed before ${number} and passes now, so nothing was changed.` : "The test for it failed before that fix and passes now, so nothing was changed.",
      actions: job?.status === "resolved" ? [{ id: "still-happens", label: ACTION_LABEL["still-happens"] }] : [],
      input: job ? { ...detail, placeholder: "What still happens?" } : followUp
    };
  }

  if (rule.group === "needs-you") {
    const waits = !job || job.status === "needs-luka";
    const by = waits ? { mark: "needs-you" as const, word: "Needs you" } : { mark: "none" as const, word: "Closed", ...took };
    const talk = run.canSteer ? steer : job ? detail : followUp;
    const page = { ...base, title, by, input: waits ? talk : followUp };
    if (!waits) return { ...page, text: said(end.sentence), actions: [] };
    switch (kind) {
      case "protected":
      case "too-large":
        return { ...page, text: join(said(run.notice), said(end.sentence)), actions: [{ id: "fix", label: "Fix it in a thread", primary: true }] };
      case "decision":
        return { ...page, text: said(end.question ?? end.sentence, 420), actions: [{ id: "answer", label: "Answer", primary: true }], input: { ...page.input, placeholder: "Your answer…" } };
      case "cant-reproduce": {
        // "Already fixed" was not proven: asking where he saw it would read as if nothing was found.
        const unproven = end.claim === "already-fixed";
        return {
          ...page,
          text: join(said(end.sentence), unproven ? "Say what still goes wrong and where you saw it." : "Say where you saw it and what you did just before."),
          actions: job ? [{ id: "add-detail", label: "Add detail", primary: true }] : [],
          input: job ? { mode: "detail", placeholder: unproven ? "What still goes wrong?" : "Where did you see it?" } : followUp
        };
      }
      case "pr-open":
        return {
          ...page,
          text: join(run.line ? said(run.line, 90) : "", said(end.sentence)),
          ...pictureParts(run),
          actions: run.status === "ready" && run.prUrl ? [{ id: "merge", label: "Merge", primary: true }, { id: "close", label: "Close", confirm: "Close it?" }] : []
        };
      default:
        return { ...page, text: said(end.sentence), actions: job ? [{ id: "try-again", label: "Try again", primary: true }] : [] };
    }
  }

  const done = { ...base, title, by: { mark: "none" as const, word: DONE_WORD[kind] ?? "Ended", ...took } };
  const talk = run.canSteer ? steer : job?.status === "needs-luka" ? detail : followUp;
  if (kind === "stopped") return { ...done, actions: job?.status === "needs-luka" ? [{ id: "try-again", label: "Try again" }] : [], input: talk };
  if (kind === "handed-over") return { ...done, text: said(run.notice), actions: run.handoff ? [{ id: "open-thread", label: "Open the thread", threadId: run.handoff.threadId }] : [], input: talk };
  return { ...done, ...(rule.group === "again" ? { text: said(end.sentence) } : {}), actions: [], input: talk };
}

/** Everything technical, as plain rows. The conversation follows under them. */
function pageDetails({ run, job, note }: PageInput): PageDetail[] {
  const rows: PageDetail[] = [];
  const add = (label: string, value: string | undefined | false | null, url?: string) => {
    if (value) rows.push({ label, value, ...(url ? { url } : {}) });
  };
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  add("You wrote", note ? clip(note, 600) : "");
  const pr = prNumber(run.prUrl);
  add("Pull request", pr && `#${pr}`, run.prUrl);
  add("Changes", run.diff && run.diff.files > 0 && `${count(run.diff.files, "file")}, ${count(run.diff.lines, "line")}`, pr ? `${run.prUrl}/files` : undefined);
  add("Merged as", short(run.mergeCommit));
  const receipt = run.proof?.receipt;
  add(
    "Proof",
    receipt
      ? `${receipt.invariant} Failed on ${short(receipt.base)}, passes on ${short(receipt.head)}.`
      : run.proof?.reason && clip(run.proof.reason, 300)
  );
  if (receipt?.files.length) add("Test", receipt.files.join(", "));
  const why = run.end?.why;
  add("Not proven", why && stop(clip(why.charAt(0).toUpperCase() + why.slice(1), 400)));
  const ci = run.timing?.ciChecks?.at(-1);
  add("Checks", ci && `${ci.name} ${(ci.conclusion ?? "unknown").toLowerCase()}${run.timing && run.timing.ciExecutions > 1 ? `, ${run.timing.ciExecutions} runs` : ""}`);
  const review = run.review;
  add(
    "Review",
    review &&
      (review.status === "approved" ? "Approved" : review.status === "blocked" ? `Blocked: ${clip((review.findings ?? []).map((f) => f.consequence).join(" "), 300)}` : `Did not run: ${clip(review.reason ?? "no reason given", 200)}`)
  );
  add("Repairs", (run.repairs ?? []).map((r) => r.summary).join("; "));
  add("Ran on", `${laneLabel(run.slot)}, ${run.agent.model}${run.agent.effort ? `, ${run.agent.effort}` : ""}`);
  const used = run.usage;
  add("Usage", used && used.turns.length > 0 && `${compactCount(used.total.input)} in, ${compactCount(used.total.output)} out, ${count(used.toolCalls, "tool call")}`);
  const undo = run.revert;
  add("Undo", undo && (undo.status === "merged" ? `Merged as ${short(undo.mergeCommit)}` : undo.status === "running" ? "Running" : clip((undo.reasons ?? []).join(" ") || "It did not merge", 300)), undo?.prUrl);
  add("Branch", run.branch);
  const sentence = run.end?.sentence;
  add("Runner", run.status !== "running" && clip((run.reasons ?? []).filter((r) => r !== sentence).join(" "), 400));
  add("Job", job && findingLabel(job.id));
  return rows;
}

/** The text a normal thread starts from: Luka's words and what the run found. He reads it before it is sent. */
export function fixDraft(i: { title: string; note: string | null; end: { kind: AutoRunEndKind; sentence: string; detail?: string }; agent: RunAgentView; notice?: string }): string {
  const found = (i.end.detail ?? i.notice ?? "").trim();
  return [
    `Fix this: ${i.title}`,
    ...(i.note ? ["", "What I wrote:", i.note] : []),
    "",
    `An auto-run on ${i.agent.model} looked into it and stopped: ${i.end.sentence}`,
    ...(found ? ["", "What it found (check it before you build on it):", found] : [])
  ].join("\n");
}
