import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import type { AgentId } from "@luka-ai-hub/core";
import type { AppServerDeps } from "../../appServerDeps.js";
import type { ChangeHistory } from "../../changeHistory.js";
import type { CheckGuard, CommandRunner, CommandRunView } from "../../commandRuns.js";
import type { HubDatabase, WorkspaceRecord } from "../../db.js";
import type { EditingTurns } from "../../editingTurns.js";
import { runGit } from "../../git.js";
import { HttpError } from "../../infra/http.js";
import type { CheckFiles, ProofOutcome, ProofRun, ProofTrigger } from "../../infra/db/proofs.js";
import type { CodeState, Reviews, Selection } from "../../uncommitted.js";
import type { WriterQueue } from "../../writers.js";
import { changedFiles, checkFiles } from "./checkFiles.js";
import type { CodeCopies, CodeCopy } from "./copy.js";
import { firstFailure, plain, tail } from "./output.js";
import { packagesIssue } from "./packages.js";

/**
 * The hub runs a project's own check after an editing turn and ties the result to the exact code
 * (ADR 0081, Jumpstart 01). The check runs in a private copy of that code (`copy.ts`). A result
 * is about one code state or about none: whatever happens to the files while the check runs, in
 * the thread's folder or by the check itself, makes it count for nothing.
 */
export interface ProofServiceDeps {
  db: HubDatabase;
  editing: EditingTurns;
  history: ChangeHistory;
  historyListeners: Set<(threadId: string) => void>;
  reviews: Reviews;
  writers: WriterQueue;
  workspace: (id: string) => WorkspaceRecord | null;
  runner: CommandRunner;
  copies: CodeCopies;
  times?: AppServerDeps["proof"];
}

/** Why a running check was ended before it finished by itself. */
type Ended = "timeout" | "stopped" | "turn" | "interrupted";
interface Job {
  threadId: string;
  command: string;
  trigger: ProofTrigger;
  /** From here on it is about the code as it was at this moment: a turn that starts ends it. */
  reading?: boolean;
  /** Set once its row exists. */
  runId?: string;
  /** The command that is running now, and where. */
  shell?: string;
  copy?: CodeCopy;
  /** What a first try that failed said. */
  firstTry?: string;
  ended?: Ended;
  abort: AbortController;
  done: Promise<void>;
}
interface Snapshot extends CodeState {
  files: CheckFiles;
}
type RunEnd = Parameters<HubDatabase["proofs"]["finish"]>[1];

const ENDED: Record<Ended, { outcome: ProofOutcome; reason: string }> = {
  timeout: { outcome: "timeout", reason: "The check took too long and was stopped." },
  stopped: { outcome: "stopped", reason: "You stopped the check." },
  turn: { outcome: "void", reason: "A new turn started while the check was running." },
  interrupted: { outcome: "interrupted", reason: "The hub restarted during the check." }
};
const endOf = (job: Job) => (job.ended ? ENDED[job.ended] : null);
const MINUTE = 60_000;
const names = (files: string[]) => (files.length > 3 ? `${files.slice(0, 3).join(", ")} and ${files.length - 3} more` : files.join(", "));

export class ProofService {
  private readonly jobs = new Map<string, Job>();
  private readonly deciding = new Map<string, Promise<void>>();
  private readonly writers = new Map<string, AgentId>();
  private line: Promise<unknown> = Promise.resolve();
  private closed = false;
  readonly longMs: number;
  private readonly timeoutMs: number;

  constructor(private readonly deps: ProofServiceDeps) {
    this.longMs = deps.times?.longMs ?? MINUTE;
    this.timeoutMs = deps.times?.timeoutMs ?? 20 * MINUTE;
    // A turn that starts takes the folder's code away from the check that is running on it.
    deps.historyListeners.add((threadId) => {
      const job = this.jobs.get(threadId);
      if (job?.reading && deps.history.state(threadId)?.turn) void this.end(job, "turn");
    });
  }

  /** Where a thread's check runs: its own worktree or nowhere. Auto-runs have their own checks. */
  place(threadId: string): Selection | null {
    const thread = this.deps.db.getThread(threadId);
    if (!thread) throw new HttpError(404, `Unknown thread: ${threadId}`);
    const workspace = this.deps.workspace(thread.workspaceId);
    return thread.autoRunId || !workspace ? null : this.deps.editing.selection(workspace, thread);
  }

  /** The code and the check in this folder, as they are now. Throws when the hub will not read it. */
  async read(s: Selection, command: string): Promise<Snapshot> {
    const code = await this.deps.reviews.code(s);
    return { ...code, files: await checkFiles(s.cwd, command) };
  }

  job(threadId: string): Job | undefined { return this.jobs.get(threadId); }

  /** Settles once it is known whether a turn that just ended starts a check. */
  async decided(threadId: string): Promise<void> { await this.deciding.get(threadId); }

  /** What the running check printed so far. */
  output(job: Job): string { return tail(this.said(job)); }

  private said(job: Job): string {
    const text = plain((job.shell && this.deps.runner.read(job.shell)?.text) || "");
    return job.copy ? job.copy.plain(text) : text;
  }

  /** The engine that last worked on this thread's code, as far as this hub saw. */
  writer(threadId: string): AgentId | null { return this.writers.get(threadId) ?? null; }

  /** A turn ended, and `wrote` changed the code. Never waits for the check, and never throws into the turn. */
  afterTurn(threadId: string, trigger: ProofTrigger, wrote: AgentId | null): void {
    if (this.closed) return;
    if (wrote) this.writers.set(threadId, wrote);
    const deciding: Promise<void> = this.decide(threadId, trigger).catch(() => undefined).finally(() => {
      if (this.deciding.get(threadId) === deciding) this.deciding.delete(threadId);
    });
    this.deciding.set(threadId, deciding);
  }

  private async decide(threadId: string, trigger: ProofTrigger): Promise<void> {
    const s = this.place(threadId);
    const check = s && this.deps.db.proofs.check(s.workspaceId);
    if (!s || !check || check.durationMs > this.longMs || !(await present(s.cwd))) return;
    const job = this.jobs.get(threadId);
    // One that still waits for this folder will see the same code. One that already read it saw
    // the code from before this turn, or he tapped just now: its own end says which.
    if (job && !job.reading) return;
    await job?.done;
    const last = this.deps.db.proofs.latest(threadId);
    const now = await this.read(s, check.command);
    if (last ? isAbout(last, check.command, now) : now.manifest === this.deps.history.state(threadId)?.start?.manifest) return;
    if (!this.jobs.has(threadId)) this.enqueue(threadId, check.command, trigger);
  }

  /** Queue a check. One runs at a time on this Mac. */
  enqueue(threadId: string, command: string, trigger: ProofTrigger): void {
    if (this.closed) throw new HttpError(503, "The hub is restarting.");
    const job: Job = { threadId, command, trigger, abort: new AbortController(), done: Promise.resolve() };
    this.jobs.set(threadId, job);
    job.done = this.run(job).catch((err: unknown) => {
      if (!this.closed) console.warn("[proof] the check could not run:", err instanceof Error ? err.message : err);
    }).finally(() => {
      if (this.jobs.get(threadId) === job) this.jobs.delete(threadId);
    });
  }

  /** End a queued or running check and wait until nothing of it runs any more. */
  async stop(threadId: string): Promise<void> {
    const job = this.jobs.get(threadId);
    if (job) await this.end(job, "stopped");
  }

  private async end(job: Job, how: Ended): Promise<void> {
    job.ended ??= how;
    job.abort.abort(new Error("The check was ended."));
    if (!job.reading) {
      // Still in the queue, maybe behind another project's long check: nothing of it runs.
      if (this.jobs.get(job.threadId) === job) this.jobs.delete(job.threadId);
      return;
    }
    if (job.shell) await this.deps.runner.stop(job.shell);
    await job.done;
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.jobs.values()].map((job) => this.end(job, "interrupted")));
  }

  /** Whoever edits this folder goes first, and nobody else's check waits for them meanwhile. */
  private async run(job: Job): Promise<void> {
    for (let done = false; !done;) {
      const s = job.ended ? null : this.place(job.threadId);
      if (!s || !(await present(s.cwd))) return;
      const wait = this.deps.writers.acquire(s.cwd, { label: "The project's check", threadId: job.threadId }, { signal: job.abort.signal });
      const release = await wait.catch(() => null);
      if (!release) return;
      release();
      const turn = this.line.then(() => this.execute(job));
      this.line = turn.catch(() => undefined);
      done = await turn;
    }
  }

  /** False when somebody took the folder while this waited in line. */
  private async execute(job: Job): Promise<boolean> {
    const { db, history, writers, copies } = this.deps;
    const s = job.ended ? null : this.place(job.threadId);
    if (!s || !(await present(s.cwd))) return true;
    if (await writers.holder(s.cwd)) return false;
    if (job.ended) return true;
    // The check never holds the folder, so it blocks no turn and no Git click: what they do
    // meanwhile is seen, and then the result counts for nothing.
    job.reading = true;
    const version = history.version(job.threadId);
    const id = randomUUID();
    const row = { id, threadId: job.threadId, workspaceId: s.workspaceId, trigger: job.trigger, command: job.command };
    let copy: CodeCopy | undefined;
    try {
      let before: Snapshot;
      try {
        const issue = await packagesIssue(s.cwd);
        if (issue) throw new Error(issue);
        before = await this.read(s, job.command);
        copy = job.copy = await copies.make(s, job.threadId);
        if (copy.links.length) throw new Error(`${names(copy.links)} ${copy.links.length === 1 ? "leads" : "lead"} out of this thread's folder, so the check would not test this code. Install the packages there, then run it.`);
        if (changedFiles(before.look, copy.look).length) throw new Error("The files changed while the hub copied them to check them. Run it again.");
      } catch (err) {
        if (job.ended) return true;
        db.proofs.start({ ...row, code: null, files: {} });
        db.proofs.finish(id, { ...nothing, outcome: "refused", reason: err instanceof Error ? err.message : "The hub could not read this code." });
        return true;
      }
      const guard = { ...await pushTargets(s.cwd), noPush: copy.noPush, empty: copy.empty };
      if (job.ended) return true;
      db.proofs.start({ ...row, code: before.manifest, files: before.files });
      job.runId = id;
      const until = Date.now() + this.timeoutMs;
      let end: RunEnd | null = null;
      for (let attempt = 1; !end; attempt++) end = await this.attempt(job, s, before, copy, version, guard, until, attempt);
      db.proofs.finish(id, end);
      return true;
    } finally {
      job.copy = undefined;
      // Nobody waits for the clean-up, and the next run of this thread clears the place again.
      void copy?.remove();
    }
  }

  /** One run of the command. Null when it failed on untouched code and gets its second try. */
  private async attempt(job: Job, s: Selection, before: Snapshot, copy: CodeCopy, version: number,
    guard: CheckGuard, until: number, attempts: number): Promise<RunEnd | null> {
    const { runner, history } = this.deps;
    const began = Date.now();
    let view: CommandRunView | null = null;
    if (!job.ended) {
      job.shell = runner.start({ threadId: job.threadId, source: job.command, command: job.command, cwd: copy.dir, folder: "", branch: s.branch, check: guard }).id;
      const timer = setTimeout(() => { job.ended ??= "timeout"; void runner.stop(job.shell!); }, Math.max(0, until - began));
      view = await runner.finished(job.shell);
      clearTimeout(timer);
    }
    const durationMs = Date.now() - began;
    const output = this.said(job);
    // Its text goes to the row, so a long log does not stay in memory.
    await runner.stopThread(job.threadId);
    const end: RunEnd = { ...nothing, exitCode: view?.exitCode ?? null, attempts, log: tail(output), durationMs };
    const early = endOf(job);
    if (early) return { ...end, ...early };

    let after: Snapshot;
    let own: string[];
    try {
      const [wrote, files] = [await copy.written(), await checkFiles(copy.dir, job.command)];
      own = [...new Set([...wrote, ...parts(before.files, files)])].sort();
      after = await this.read(s, job.command);
    } catch (err) {
      return { ...end, outcome: "void", reason: `The hub could not read the code after the check. ${err instanceof Error ? err.message : ""}`.trim() };
    }
    // Both can also happen while the files were read again.
    const late = endOf(job) ?? (history.version(job.threadId) === version ? null : ENDED.turn);
    if (late) return { ...end, ...late };
    if (own.length) {
      return { ...end, outcome: "void", touched: own,
        reason: `The check itself wrote ${names(own)} in the hub's copy, so this result counts for no code. Your files are as they were.` };
    }
    const touched = [...new Set([...changedFiles(before.touch, after.touch), ...parts(before.files, after.files)])].sort();
    if (touched.length || after.manifest !== before.manifest) {
      return { ...end, outcome: "void", touched, reason: touched.length
        ? `${names(touched)} ${touched.length === 1 ? "was" : "were"} written while the check was running, so this result counts for no code.`
        : "The code changed while the check was running, so this result counts for no code." };
    }
    if (view?.status !== "exited" || view.exitCode === null) return { ...end, outcome: "died", reason: view?.error ?? "The check ended without a result." };
    if (view.exitCode === 0) return { ...end, outcome: "passed", failure: job.firstTry ?? "" };
    const failure = firstFailure(output);
    if (attempts > 1) return { ...end, outcome: "failed", failure };
    job.firstTry = failure;
    return null;
  }
}

const nothing: RunEnd = { outcome: "died", reason: null, exitCode: null, attempts: 0, touched: [], failure: "", log: "", durationMs: null };

/** Whether a result is about exactly this check on exactly this code. */
export function isAbout(run: ProofRun, command: string, now: Snapshot): boolean {
  return (run.outcome === "passed" || run.outcome === "failed") && run.command === command &&
    run.code === now.manifest && changedFiles(run.files, now.files).length === 0;
}

export const present = (dir: string) => fs.lstat(dir).then((s) => s.isDirectory(), () => false);

/** The files of a check that differ, without the entry inside them. */
const parts = (before: CheckFiles, now: CheckFiles) => changedFiles(before, now).map((name) => name.split("#")[0]);

/** Everything this repository's Git config could push to. */
async function pushTargets(cwd: string): Promise<Pick<CheckGuard, "remotes" | "addresses">> {
  const { stdout } = await runGit(["config", "-z", "--get-regexp", String.raw`^(remote\..*\.(url|pushurl)|branch\..*\.(remote|pushremote)|remote\.pushdefault)$`], { cwd, allowFailure: true });
  const found = stdout.split("\0").filter(Boolean).map((entry) => entry.split("\n") as [string, string]);
  const remotes = [...new Set(found.flatMap(([key]) => /^remote\.(.*)\.(?:url|pushurl)$/i.exec(key)?.[1] ?? []))];
  // `git push -u <address>` leaves an address where a remote's name belongs.
  return { remotes, addresses: [...new Set(found.map(([, value]) => value))].filter((value) => value && value !== "." && !remotes.includes(value)) };
}
