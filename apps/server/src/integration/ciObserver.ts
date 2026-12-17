import {
  type CiCheck, type CiEvidence, ciLabel, type CiState, ciState, type CiWait, ciWait, combineCi, MAX_CI_CHECKS
} from "@luka-ai-hub/core";
import { defaultRunPrCmd, isPersonalGithubRemote, type PrCommandRunner, verifyPersonalGithubUser } from "../gitPr.js";

/**
 * Follows the CI an agent is waiting for (ADR 0077), so the thread can show the real checks.
 *
 * - Runs only while a tool call of this turn waits for CI (`gh pr checks --watch`, `gh run watch`,
 *   `gh event listen` on a pull request). One reader per wait, never one per viewer.
 * - Read only: `gh api` GETs through the personal sign-in the hub already uses for pull requests.
 * - Every check belongs to one repo, one head commit, one workflow run and one attempt, read again
 *   each time. What can't be tied to them is left out, and the wait stays an unnamed wait.
 * - Display evidence. Merging keeps its own check of the head commit (`integration/github.ts`).
 */

export const CI_READ_MS = 15_000;
const CI_MAX_MS = 90 * 60_000;
/** Unchanged evidence is sent again this often, so its age stays true. */
const CI_REFRESH_MS = 45_000;

interface RunJson {
  id?: unknown; run_attempt?: unknown; head_sha?: unknown; head_branch?: unknown; status?: unknown; conclusion?: unknown; workflow_id?: unknown; event?: unknown;
}
interface StepJson { name?: unknown; number?: unknown; status?: unknown; conclusion?: unknown }
interface JobJson { id?: unknown; run_id?: unknown; run_attempt?: unknown; head_sha?: unknown; name?: unknown; status?: unknown; conclusion?: unknown; steps?: unknown }
interface PullJson { number?: unknown; head?: { sha?: unknown } }

/** Runner housekeeping, not a stage of the work. */
const HOUSEKEEPING = /^(?:Set up job|Complete job|Initialize containers|Stop containers|Post |Pre |Run actions\/)/;
const SHA = /^[0-9a-f]{40}$/;
const id = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined);

type Observation = Pick<CiEvidence, "key" | "state" | "checks">;

export interface CiObserverOptions {
  cwd: string;
  expectedUser: string;
  emit: (evidence: CiEvidence) => void;
  runCmd?: PrCommandRunner;
  now?: () => number;
}

/** A scheduled or hand-started run on the same commit is not a check of the pull request. */
const CHECK_EVENTS: readonly unknown[] = ["pull_request", "pull_request_target", "push"];

/** The newest run of each workflow on this commit. A rerun keeps its id and raises its attempt. */
function latestRuns(runs: RunJson[], sha: string): RunJson[] {
  const newest = new Map<string, RunJson>();
  for (const run of runs) {
    if (run.head_sha !== sha || !id(run.id) || !id(run.run_attempt) || !CHECK_EVENTS.includes(run.event)) continue;
    const workflow = `${run.workflow_id}:${run.event}`;
    const known = newest.get(workflow);
    if (!known || (run.id as number) > (known.id as number)) newest.set(workflow, run);
  }
  return [...newest.values()].sort((a, b) => (a.id as number) - (b.id as number));
}

function jobChecks(jobs: JobJson[]): CiCheck[] {
  const only = jobs.length === 1 ? jobs[0]! : undefined;
  const steps = only && Array.isArray(only.steps) ? (only.steps as StepJson[]) : [];
  const stages = steps.filter((step) => typeof step.name === "string" && !HOUSEKEEPING.test(step.name));
  // A single job says more by its steps; several jobs are the checks themselves.
  if (only && stages.length) {
    return stages.map((step) => ({ id: `${only.id}:${step.number}`, label: ciLabel(step.name), state: ciState(step.status, step.conclusion) }));
  }
  return jobs.map((job) => ({ id: String(job.id), label: ciLabel(job.name), state: ciState(job.status, job.conclusion) }));
}

/** Keeps every failed and open check when there are more than fit. */
function bounded(checks: CiCheck[]): CiCheck[] {
  const done = (check: CiCheck) => check.state === "passed" || check.state === "skipped";
  const extra = checks.length - MAX_CI_CHECKS;
  let drop = extra;
  return (extra <= 0 ? checks : checks.filter((check) => !(done(check) && drop-- > 0))).slice(0, MAX_CI_CHECKS);
}

export class CiObserver {
  private readonly run: PrCommandRunner;
  private readonly now: () => number;
  private current?: { toolId: string; wait: CiWait; seq: number; startedAt: number; last?: Observation; sentAt: number; ended: boolean };
  private timer?: NodeJS.Timeout;
  private verified?: Promise<string>;

  constructor(private readonly opts: CiObserverOptions) {
    this.run = opts.runCmd ?? defaultRunPrCmd;
    this.now = opts.now ?? Date.now;
  }

  /** Every tool event of the turn. Anything that is not a CI wait costs one regular expression. */
  tool(ev: { toolId?: string; toolStatus?: string; toolCommand?: string }): void {
    if (!ev.toolId) return;
    if (ev.toolStatus === "running") {
      const wait = ciWait(ev.toolCommand);
      if (!wait || this.current?.toolId === ev.toolId) return;
      clearTimeout(this.timer);
      this.current = { toolId: ev.toolId, wait, seq: 0, startedAt: this.now(), sentAt: 0, ended: false };
      this.send({ state: "unknown", checks: [] });
      void this.read(this.current);
    } else if (this.current?.toolId === ev.toolId && !this.current.ended) {
      clearTimeout(this.timer);
      this.current.ended = true;
      void this.read(this.current);
    }
  }

  /** The turn is over: nothing is read or sent after this. */
  stop(): void {
    clearTimeout(this.timer);
    this.current = undefined;
  }

  private send(seen: Observation): void {
    const current = this.current!;
    current.sentAt = this.now();
    if (seen.key) current.last = seen;
    this.opts.emit({ toolId: current.toolId, seq: (current.seq += 1), ...seen, observedAt: current.sentAt, ...(current.ended ? { ended: true } : {}) });
  }

  private async read(wait: NonNullable<CiObserver["current"]>): Promise<void> {
    let seen: Observation | undefined;
    const final = wait.ended;
    try {
      seen = await this.observe(wait.wait);
    } catch {
      // Not signed in, offline or no access. The last real read stands and its age keeps growing.
    }
    // Stopped, replaced by another wait, or ended while this was on its way: that read answers.
    if (this.current !== wait || wait.ended !== final) return;
    if (seen && (final || JSON.stringify(seen) !== JSON.stringify(wait.last) || this.now() - wait.sentAt >= CI_REFRESH_MS)) this.send(seen);
    else if (final) this.send(wait.last ?? { state: "unknown", checks: [] });
    if (final || this.now() - wait.startedAt > CI_MAX_MS) return;
    this.timer = setTimeout(() => void this.read(wait), CI_READ_MS);
    this.timer.unref?.();
  }

  private async api<T>(path: string): Promise<T> {
    const res = await this.run("gh", ["api", "--method", "GET", path], this.opts.cwd);
    if (res.exitCode !== 0) throw new Error("GitHub read failed");
    return JSON.parse(res.stdout) as T;
  }

  private async observe(wait: CiWait): Promise<Observation | undefined> {
    const { cwd, expectedUser } = this.opts;
    if (wait.elsewhere) return;
    const origin = (await this.run("git", ["remote", "get-url", "origin"], cwd)).stdout.trim();
    const slug = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin)?.[1];
    const repo = wait.repo ?? slug;
    // Personal repos only (ADR 0015), and only with the personal sign-in.
    if (!repo || !expectedUser.trim() || !isPersonalGithubRemote(`https://github.com/${repo}/`, expectedUser)) return;
    this.verified ??= verifyPersonalGithubUser(expectedUser, this.run, cwd);
    try {
      await this.verified;
    } catch (err) {
      this.verified = undefined;
      throw err;
    }

    if (wait.runId) {
      const run = await this.api<RunJson>(`repos/${repo}/actions/runs/${wait.runId}`);
      const sha = typeof run.head_sha === "string" ? run.head_sha : "";
      if (run.id !== wait.runId || !SHA.test(sha)) return;
      const head = typeof run.head_branch === "string" ? await this.branchHead(repo, run.head_branch) : undefined;
      const seen = await this.observeRuns(repo, sha, [run]);
      return seen && head && head.sha !== sha ? { ...seen, state: "superseded" } : seen;
    }

    const head = wait.pr ? await this.pullHead(repo, wait.pr) : repo === slug ? await this.branchHead(repo, await this.branch()) : undefined;
    if (!head) return;
    const { workflow_runs: runs } = await this.api<{ workflow_runs?: RunJson[] }>(`repos/${repo}/actions/runs?head_sha=${head.sha}&per_page=50`);
    return this.observeRuns(repo, head.sha, latestRuns(Array.isArray(runs) ? runs : [], head.sha));
  }

  private async branch(): Promise<string> {
    return (await this.run("git", ["rev-parse", "--abbrev-ref", "HEAD"], this.opts.cwd)).stdout.trim();
  }

  private async pullHead(repo: string, pr: number): Promise<{ sha: string } | undefined> {
    const pull = await this.api<PullJson>(`repos/${repo}/pulls/${pr}`);
    const sha = pull.head?.sha;
    return pull.number === pr && typeof sha === "string" && SHA.test(sha) ? { sha } : undefined;
  }

  private async branchHead(repo: string, branch: string): Promise<{ sha: string } | undefined> {
    if (!branch || branch === "HEAD") return;
    const owner = repo.split("/")[0]!;
    const pulls = await this.api<PullJson[]>(`repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=2`);
    const sha = Array.isArray(pulls) && pulls.length === 1 ? pulls[0]!.head?.sha : undefined;
    return typeof sha === "string" && SHA.test(sha) ? { sha } : undefined;
  }

  private async observeRuns(repo: string, sha: string, runs: RunJson[]): Promise<Observation | undefined> {
    if (!runs.length) return;
    const jobs: JobJson[] = [];
    for (const run of runs.slice(0, 6)) {
      const found = await this.api<{ jobs?: JobJson[] }>(`repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=50`);
      jobs.push(...(Array.isArray(found.jobs) ? found.jobs : []).filter((job) =>
        id(job.id) && job.run_id === run.id && job.run_attempt === run.run_attempt && job.head_sha === sha));
    }
    const states: CiState[] = runs.map((run) => ciState(run.status, run.conclusion));
    const checks = bounded(jobChecks(jobs));
    // GitHub closes the run a moment after its last job. A failed check is already a fact.
    const state = checks.some((check) => check.state === "failed") ? "failed" : combineCi(states);
    return { key: `${repo}@${sha.slice(0, 12)}#${runs.map((run) => `${run.id}.${run.run_attempt}`).join(",")}`, state, checks };
  }
}
