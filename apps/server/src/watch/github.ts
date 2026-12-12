import type { ObservationInput, ObservationStatus, WatchStore } from "./store.js";

/**
 * Read-only GitHub REST polling for the watch loop (ADR 0024 Phase 1).
 *
 * - Uses a read-only token from env (HUB_GITHUB_READ_TOKEN), never `gh` or Luka's
 *   push login, and never hands it to an agent (stripped in agentGuards).
 * - Every GET sends `If-None-Match` with the last ETag; a 304 reuses the cached
 *   body and does not count against the rate limit.
 * - Only GET requests exist here. Nothing posts, comments or merges.
 */

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export interface GitHubClientOptions {
  token?: string;
  store: Pick<WatchStore, "getHttpCache" | "putHttpCache">;
  fetch?: FetchLike;
  apiBase?: string;
  timeoutMs?: number;
}

export interface GitHubResponse<T> {
  data: T;
  /** True when GitHub answered 304 and the cached body was used. */
  notModified: boolean;
}

export class GitHubClient {
  private readonly apiBase: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  /** Request counts for the current process, for the status endpoint. */
  readonly stats = { requests: 0, notModified: 0, errors: 0, rateLimitRemaining: null as number | null };

  constructor(private readonly opts: GitHubClientOptions) {
    this.apiBase = (opts.apiBase ?? "https://api.github.com").replace(/\/+$/, "");
    this.fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  get configured(): boolean {
    return Boolean(this.opts.token);
  }

  async get<T>(pathAndQuery: string): Promise<GitHubResponse<T>> {
    if (!this.opts.token) throw new GitHubError(0, "HUB_GITHUB_READ_TOKEN is not set");
    const url = `${this.apiBase}${pathAndQuery}`;
    const cached = this.opts.store.getHttpCache(url);
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "luka-ai-hub-watch",
      Authorization: `Bearer ${this.opts.token}`
    };
    if (cached) headers["If-None-Match"] = cached.etag;
    this.stats.requests += 1;
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error) {
      this.stats.errors += 1;
      throw new GitHubError(0, `GitHub request failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    const remaining = Number.parseInt(res.headers.get("x-ratelimit-remaining") ?? "", 10);
    if (Number.isFinite(remaining)) this.stats.rateLimitRemaining = remaining;
    if (res.status === 304 && cached) {
      this.stats.notModified += 1;
      return { data: cached.body as T, notModified: true };
    }
    if (res.status !== 200) {
      this.stats.errors += 1;
      let message = `GitHub ${res.status} for ${pathAndQuery}`;
      try {
        const body = (await res.json()) as { message?: unknown };
        if (typeof body?.message === "string") message = `${message}: ${body.message}`;
      } catch {
        // Keep the status-only message.
      }
      throw new GitHubError(res.status, message);
    }
    const data = (await res.json()) as T;
    const etag = res.headers.get("etag");
    if (etag) this.opts.store.putHttpCache(url, etag, data);
    return { data, notModified: false };
  }
}

/** `owner/repo`, letters, digits, `.`, `_`, `-` only. */
export function isRepoSlug(value: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value);
}

// ---- Repo metadata and files ------------------------------------------------

/** The repo's default branch (`main`, `master`, ...). ETag-cached, so a repeat is a free 304. */
export async function getDefaultBranch(client: GitHubClient, repo: string): Promise<string> {
  const { data } = await client.get<{ default_branch?: unknown }>(`/repos/${repo}`);
  return typeof data?.default_branch === "string" && data.default_branch ? data.default_branch : "main";
}

/**
 * A text file from the repo's default branch (Contents API, needs Contents: read).
 * Used for STATE.md, so drift follows what is merged, not a local checkout.
 */
export async function getRepoTextFile(client: GitHubClient, repo: string, filePath: string): Promise<string> {
  const encoded = filePath.split("/").map(encodeURIComponent).join("/");
  const { data } = await client.get<{ type?: unknown; encoding?: unknown; content?: unknown }>(
    `/repos/${repo}/contents/${encoded}`
  );
  if (data?.type !== "file" || data.encoding !== "base64" || typeof data.content !== "string") {
    throw new GitHubError(0, `${repo}/${filePath} is not a readable file`);
  }
  return Buffer.from(data.content, "base64").toString("utf8");
}

// ---- CI on the default branch ----------------------------------------------

interface WorkflowRunJson {
  id: number;
  name?: string | null;
  workflow_id?: number;
  run_number?: number;
  status?: string | null;
  conclusion?: string | null;
  html_url?: string;
  head_sha?: string;
  head_branch?: string | null;
  /** `push`, `pull_request`, `schedule`, ... or `dynamic` for GitHub-run jobs (Dependabot updates, Copilot review, CodeQL default setup). */
  event?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface CiRunStatus {
  repo: string;
  branch: string;
  workflow: string;
  runId: number;
  runNumber: number | null;
  status: string;
  conclusion: string | null;
  level: ObservationStatus;
  url: string | null;
  headSha: string | null;
  updatedAt: string | null;
}

const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure", "action_required"]);

export function runLevel(status: string | null | undefined, conclusion: string | null | undefined): ObservationStatus {
  if (status !== "completed") return "info";
  if (conclusion === "success" || conclusion === "skipped" || conclusion === "neutral") return "ok";
  if (conclusion && FAILED_CONCLUSIONS.has(conclusion)) return "fail";
  return "warn";
}

/**
 * Latest run per workflow (GitHub lists runs newest first). `dynamic` runs are
 * GitHub's own jobs, not the repo's CI: each Dependabot update gets its own name,
 * so they would crowd the list, and a failed one would read as red CI.
 */
export function latestRunsPerWorkflow(repo: string, branch: string, runs: WorkflowRunJson[]): CiRunStatus[] {
  const seen = new Map<string, CiRunStatus>();
  for (const run of runs) {
    if (run.event === "dynamic") continue;
    const workflow = run.name || `workflow ${run.workflow_id ?? "?"}`;
    if (seen.has(workflow)) continue;
    seen.set(workflow, {
      repo,
      branch,
      workflow,
      runId: run.id,
      runNumber: run.run_number ?? null,
      status: run.status ?? "unknown",
      conclusion: run.conclusion ?? null,
      level: runLevel(run.status, run.conclusion),
      url: run.html_url ?? null,
      headSha: run.head_sha ?? null,
      updatedAt: run.updated_at ?? run.created_at ?? null
    });
  }
  return [...seen.values()].sort((a, b) => a.workflow.localeCompare(b.workflow));
}

export function ciObservation(run: CiRunStatus): ObservationInput {
  return {
    collector: "ci",
    subject: `ci:${run.repo}@${run.branch}:${run.workflow}`,
    idempotencyKey: `ci:${run.repo}:${run.runId}:${run.status}:${run.conclusion ?? "-"}`,
    status: run.level,
    data: run
  };
}

export async function collectCi(client: GitHubClient, repo: string, branch?: string): Promise<CiRunStatus[]> {
  branch ??= await getDefaultBranch(client, repo);
  const q = `/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&exclude_pull_requests=true&per_page=20`;
  const { data } = await client.get<{ workflow_runs?: WorkflowRunJson[] }>(q);
  return latestRunsPerWorkflow(repo, branch, data.workflow_runs ?? []);
}

// ---- Pull requests --------------------------------------------------------

interface PullJson {
  number: number;
  title?: string;
  state?: string;
  draft?: boolean;
  html_url?: string;
  user?: { login?: string } | null;
  head?: { ref?: string; sha?: string };
  base?: { ref?: string };
  updated_at?: string;
  merged_at?: string | null;
}

export type ChecksState = "passing" | "failing" | "running" | "none";

export interface PrStatus {
  repo: string;
  number: number;
  title: string;
  state: "open" | "merged";
  draft: boolean;
  url: string | null;
  author: string | null;
  headRef: string | null;
  baseRef: string | null;
  headSha: string | null;
  updatedAt: string | null;
  mergedAt: string | null;
  checks: ChecksState;
  failedChecks: string[];
}

/** Folds a PR head's workflow runs into one state (latest run per workflow). */
export function summarizeChecks(repo: string, runs: WorkflowRunJson[]): { checks: ChecksState; failedChecks: string[] } {
  const latest = latestRunsPerWorkflow(repo, "", runs);
  if (latest.length === 0) return { checks: "none", failedChecks: [] };
  const failed = latest.filter((r) => r.level === "fail" || r.level === "warn").map((r) => r.workflow);
  if (failed.length > 0) return { checks: "failing", failedChecks: failed };
  if (latest.some((r) => r.level === "info")) return { checks: "running", failedChecks: [] };
  return { checks: "passing", failedChecks: [] };
}

function toPr(repo: string, pull: PullJson, state: PrStatus["state"]): PrStatus {
  return {
    repo,
    number: pull.number,
    // Third-party text (e.g. Dependabot): shown as data only, never treated as a task.
    title: String(pull.title ?? "").slice(0, 200),
    state,
    draft: Boolean(pull.draft),
    url: pull.html_url ?? null,
    author: pull.user?.login ?? null,
    headRef: pull.head?.ref ?? null,
    baseRef: pull.base?.ref ?? null,
    headSha: pull.head?.sha ?? null,
    updatedAt: pull.updated_at ?? null,
    mergedAt: pull.merged_at ?? null,
    checks: "none",
    failedChecks: []
  };
}

export function prLevel(pr: PrStatus): ObservationStatus {
  if (pr.state === "merged") return "ok";
  if (pr.checks === "failing") return "fail";
  if (pr.checks === "running") return "info";
  return pr.draft ? "info" : "warn";
}

export function prObservation(pr: PrStatus): ObservationInput {
  const key =
    pr.state === "merged"
      ? `pr:${pr.repo}#${pr.number}:merged`
      : `pr:${pr.repo}#${pr.number}:${pr.headSha ?? "-"}:${pr.checks}:${pr.draft ? "draft" : "ready"}`;
  return { collector: "prs", subject: `pr:${pr.repo}#${pr.number}`, idempotencyKey: key, status: prLevel(pr), data: pr };
}

/** Open PRs with their check state, plus PRs merged recently (newest first). */
export async function collectPullRequests(
  client: GitHubClient,
  repo: string
): Promise<{ open: PrStatus[]; merged: PrStatus[] }> {
  const openRes = await client.get<PullJson[]>(`/repos/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=50`);
  const open: PrStatus[] = [];
  for (const pull of openRes.data ?? []) {
    const pr = toPr(repo, pull, "open");
    if (pr.headSha) {
      const runs = await client.get<{ workflow_runs?: WorkflowRunJson[] }>(
        `/repos/${repo}/actions/runs?head_sha=${encodeURIComponent(pr.headSha)}&per_page=20`
      );
      Object.assign(pr, summarizeChecks(repo, runs.data.workflow_runs ?? []));
    }
    open.push(pr);
  }
  const closedRes = await client.get<PullJson[]>(`/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=30`);
  const merged = (closedRes.data ?? []).filter((p) => p.merged_at).map((p) => toPr(repo, p, "merged"));
  open.sort((a, b) => a.number - b.number);
  merged.sort((a, b) => String(b.mergedAt).localeCompare(String(a.mergedAt)) || b.number - a.number);
  return { open, merged };
}
