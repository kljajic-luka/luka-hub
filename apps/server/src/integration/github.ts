import { isRepoSlug, type GitHubClient } from "../watch/github.js";
import { AUTO_RUN_LABEL } from "../autoRun/guardrails.js";
import {
  VERIFY, type CandidateObservation, type CheckEvidence, type RepositoryObservation, type Risk, type WorkContext
} from "./model.js";

type Reader = Pick<GitHubClient, "get">;

interface Pull {
  number: number;
  state?: string;
  draft?: boolean;
  head?: { sha?: string; ref?: string };
  base?: { sha?: string; ref?: string };
  created_at?: string;
  updated_at?: string;
  merged_at?: string | null;
  merge_commit_sha?: string | null;
  mergeable?: boolean | null;
  mergeable_state?: string;
  user?: { login?: string };
  labels?: { name?: string }[];
  changed_files?: number;
}

interface CheckRun {
  name?: string;
  head_sha?: string;
  app?: { id?: number };
  check_suite?: { id?: number };
  status?: string;
  conclusion?: string | null;
  details_url?: string;
  started_at?: string;
  completed_at?: string;
}

interface ActionsRun {
  check_suite_id?: number;
  path?: string;
  head_sha?: string;
  event?: string;
}

interface BranchRule {
  type?: string;
  parameters?: { required_status_checks?: { context?: string; integration_id?: number | null }[] };
}

function supportsCheckProfile(rules: BranchRule[] | null): boolean {
  if (!Array.isArray(rules) || rules.some((rule) => ["workflows", "required_workflows", "merge_queue"].includes(rule.type ?? ""))) return false;
  const requirements = rules.filter((rule) => rule.type === "required_status_checks")
    .flatMap((rule) => rule.parameters?.required_status_checks ?? [{ context: "" }]);
  return requirements.length > 0 && requirements.every((check) =>
    check.context === VERIFY.name && (check.integration_id == null || check.integration_id === VERIFY.appId));
}

const validSha = (value: unknown): string | null =>
  typeof value === "string" && /^[0-9a-f]{40}$/.test(value) ? value : null;

const time = (value?: string | null): string | null =>
  value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

function checkStatus(run: CheckRun): CheckEvidence["status"] {
  if (run.status && run.status !== "completed") return "pending";
  if (run.status !== "completed") return "unknown";
  if (run.conclusion === "success") return "passed";
  return ["failure", "timed_out", "action_required", "startup_failure"].includes(run.conclusion ?? "")
    ? "failed" : "unknown";
}

function riskFromPaths(files: string[]): Risk {
  if (files.some((path) => /^(\.github\/|AGENTS\.md$|ops\/.*(?:push|checks|craft)|apps\/server\/(?:src\/)?(?:gitPr|integration\/|autoRun\/(?:guardrails|runner)))/i.test(path))) {
    return "merge-policy";
  }
  if (files.some((path) => /(?:^|[/.\-_])(?:credentials?|secrets?|tokens?|\.env)(?:$|[/.\-_])/i.test(path))) return "credentials";
  if (files.some((path) => /(?:auth|permission|access.?control|agentGuards)/i.test(path))) return "permissions";
  if (files.some((path) => /(?:migrations?|\bdb\.ts$|storage|purge|retention)/i.test(path))) return "data-loss";
  return "unknown";
}

export interface GitHubSourceOptions {
  /** Only trusted local records, resolved against the observed repository, PR and head. */
  context?: (repo: string, number: number, headSha: string) => WorkContext | null;
  now?: () => Date;
  tracked?: readonly number[];
}

/** Read-only reconciliation. A webhook or poll trigger requests a fresh read, regardless of payload order. */
export async function collectGitHub(
  reader: Reader, repo: string, branch: string, options: GitHubSourceOptions = {}
): Promise<RepositoryObservation> {
  if (!isRepoSlug(repo) || repo.split("/").some((part) => part === "." || part === "..")) {
    throw new Error("Invalid GitHub repository identity.");
  }
  const root = `/repos/${repo}`;
  const errors = new Set<string>();
  const get = async <T>(endpoint: string) => (await reader.get<T>(root + endpoint)).data;
  const read = async <T>(endpoint: string): Promise<T | null> => {
    try {
      return await get<T>(endpoint);
    } catch (error) {
      const status = error && typeof error === "object" && "status" in error ? ` (HTTP ${error.status})` : "";
      errors.add(`Could not read ${endpoint}${status}.`);
      return null;
    }
  };

  async function listOpen(): Promise<Pull[]> {
    const list: Pull[] = [];
    for (let page = 1; page <= 20; page += 1) {
      const rows = await get<Pull[]>(`/pulls?state=open&base=${encodeURIComponent(branch)}&sort=created&direction=asc&per_page=100&page=${page}`);
      if (!Array.isArray(rows)) throw new Error("GitHub open PR listing is unavailable.");
      list.push(...rows);
      if (rows.length < 100) return list;
    }
    throw new Error("Open PR listing exceeded the observation limit.");
  }

  async function readBase() {
    const info = await read<{ commit?: { sha?: string } }>(`/branches/${encodeURIComponent(branch)}`);
    return validSha(info?.commit?.sha);
  }

  async function parents(sha: string) {
    const commit = await read<{ sha?: string; parents?: { sha?: string }[] }>(`/git/commits/${sha}`);
    return commit?.sha === sha && Array.isArray(commit.parents) ? commit.parents.map((parent) => validSha(parent.sha)) : [];
  }

  const checksBySha = new Map<string, Promise<CheckEvidence[]>>();
  function checks(sha: string | null): Promise<CheckEvidence[]> {
    if (!sha) return Promise.resolve([]);
    const existing = checksBySha.get(sha);
    if (existing) return existing;
    const request = (async () => {
      const [checkPage, workflowPage] = await Promise.all([
        read<{ total_count?: number; check_runs?: CheckRun[] }>(`/commits/${sha}/check-runs?filter=latest&per_page=100`),
        read<{ total_count?: number; workflow_runs?: ActionsRun[] }>(`/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`)
      ]);
      const runs = checkPage?.check_runs;
      if (!Array.isArray(runs) || checkPage?.total_count !== runs.length) return [];
      const workflows = workflowPage?.workflow_runs;
      const suites = new Map(Array.isArray(workflows) && workflowPage?.total_count === workflows.length
        ? workflows.filter((run) => run.check_suite_id && run.head_sha === sha).map((run) => [run.check_suite_id, run])
        : []);
      return runs.filter((run) => run.name === VERIFY.name && validSha(run.head_sha)).map((run) => {
        const workflow = suites.get(run.check_suite?.id);
        return {
          name: VERIFY.name, sha: run.head_sha!, appId: run.app?.id ?? null,
          status: checkStatus(run), workflow: workflow?.path ?? null, event: workflow?.event ?? null,
          url: run.details_url ?? null, startedAt: time(run.started_at), completedAt: time(run.completed_at)
        };
      });
    })();
    checksBySha.set(sha, request);
    return request;
  }

  async function changedPaths(pr: Pull): Promise<string[] | null> {
    if (!Number.isSafeInteger(pr.changed_files) || !pr.changed_files || pr.changed_files > 3000) return null;
    const paths: string[] = [];
    let seen = 0;
    for (let page = 1; seen < pr.changed_files; page += 1) {
      const rows = await read<{ filename?: string; previous_filename?: string }[]>(`/pulls/${pr.number}/files?per_page=100&page=${page}`);
      if (!Array.isArray(rows) || rows.length !== Math.min(100, pr.changed_files - seen)) return null;
      for (const row of rows) {
        if (!row.filename) return null;
        paths.push(row.filename);
        if (row.previous_filename) paths.push(row.previous_filename);
      }
      seen += rows.length;
    }
    return paths;
  }

  async function observe(listed: Pull, open: boolean, base: string | null): Promise<CandidateObservation> {
    const detail = open ? await read<Pull>(`/pulls/${listed.number}`) : listed;
    const pr = detail ?? listed;
    const head = validSha(pr.head?.sha);
    const baseSha = validSha(pr.base?.sha);
    const state = !detail || !pr.base?.ref ? "unknown" : pr.base.ref !== branch ? "out-of-scope"
      : pr.merged_at ? "merged" : pr.state === "open" || pr.state === "closed" ? pr.state : "unknown";
    const mergeSha = validSha(pr.merge_commit_sha);
    const context = head ? options.context?.(repo, pr.number, head) ?? null : null;
    const [parentShas, paths, headChecks] = await Promise.all([
      mergeSha && (state === "merged" || (state === "open" && pr.mergeable === true)) ? parents(mergeSha) : [],
      state === "open" ? changedPaths(pr) : null,
      checks(head)
    ]);
    const candidate = state === "open" && mergeSha && head && baseSha && baseSha === base &&
      head !== baseSha && parentShas.length === 2 && parentShas[0] === baseSha && parentShas[1] === head
      ? { sha: mergeSha, headSha: head, baseSha } : null;
    const inferred = riskFromPaths(paths ?? []);
    const entry: CandidateObservation = {
      number: listed.number, state, headSha: head, baseSha,
      candidate, context, checks: [...headChecks, ...await checks(candidate?.sha ?? (state === "merged" ? mergeSha : null))],
      createdAt: time(pr.created_at), updatedAt: time(pr.updated_at), mergedAt: time(pr.merged_at),
      mergeSha: state === "merged" ? mergeSha : null,
      mergeBaseSha: state === "merged" && parentShas.length === 1 ? parentShas[0] : null,
      branch: pr.head?.ref ?? null, author: pr.user?.login ?? null, draft: pr.draft ?? null,
      mergeability: pr.mergeable === true ? "mergeable" : pr.mergeable === false ? "conflicting" : "unknown",
      githubReady: pr.mergeable_state ? pr.mergeable_state === "clean" : null,
      autoRun: /^[^/]+\/auto-/.test(pr.head?.ref ?? "") ||
        (pr.labels?.some((label) => label.name === AUTO_RUN_LABEL) ?? null),
      risk: inferred !== "unknown" ? inferred : paths ? context?.risk ?? "unknown" : "unknown"
    };
    if (state === "merged" && entry.mergeBaseSha) {
      // Actual pre-merge base CI is documentary evidence only. It cannot prove PR readiness.
      entry.checks.push(...await checks(entry.mergeBaseSha));
    }
    return entry;
  }

  const [base, open, recent] = await Promise.all([
    readBase(), listOpen(), read<Pull[]>(`/pulls?state=closed&base=${encodeURIComponent(branch)}&sort=updated&direction=desc&per_page=10`)
  ]);
  const prs = new Map<number, CandidateObservation>();
  const sources = [...open.map((pr) => ({ pr, open: true })), ...(recent ?? []).map((pr) => ({ pr, open: false }))];
  // Bound concurrent API requests even when many PRs are open.
  for (let start = 0; start < sources.length; start += 4) {
    const batch = await Promise.all(sources.slice(start, start + 4).map((row) => observe(row.pr, row.open, base)));
    for (const entry of batch) {
      if (!prs.has(entry.number)) prs.set(entry.number, entry);
    }
  }
  const tracked = new Set(options.tracked);
  const additional = new Set([...tracked, ...[...prs.values()].flatMap((pr) => pr.context?.dependencies ?? [])]);
  for (const number of additional) {
    if (prs.has(number) || !Number.isSafeInteger(number) || number < 1) continue;
    const pr = await read<Pull>(`/pulls/${number}`);
    if (pr && (tracked.has(number) || (pr.merged_at && pr.base?.ref === branch))) {
      prs.set(number, await observe(pr, false, base));
    }
  }
  const mainChecks = await checks(base);
  const [finalBase, finalOpen, rules] = await Promise.all([
    readBase(), listOpen(), read<BranchRule[]>(`/rules/branches/${encodeURIComponent(branch)}`)
  ]);
  const checkProfileVerified = supportsCheckProfile(rules);
  if (!checkProfileVerified) errors.add("Effective GitHub rules do not confirm the supported required check profile.");
  const finalHeads = new Map(finalOpen.map((pr) => [pr.number, pr]));
  for (const [number, entry] of prs) {
    if (entry.state !== "open") continue;
    const final = finalHeads.get(number);
    if (!final || final.head?.sha !== entry.headSha || time(final.updated_at) !== entry.updatedAt) {
      prs.set(number, { ...entry, state: "unknown", candidate: null });
      errors.add(`PR #${number} changed during observation.`);
    }
  }
  for (const pr of finalOpen) {
    if (!prs.has(pr.number)) {
      prs.set(pr.number, { ...await observe(pr, false, null), state: "unknown" });
    }
  }
  if (!base || base !== finalBase) errors.add("Base was unavailable or changed during observation.");
  return {
    repo, branch, baseSha: base === finalBase ? base : null, mainChecks, checkProfileVerified,
    observedAt: (options.now ?? (() => new Date()))().toISOString(), prs: [...prs.values()], errors: [...errors].sort()
  };
}
