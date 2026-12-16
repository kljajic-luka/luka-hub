import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { scrubPersonalEnv } from "@luka-ai-hub/core";
import { GitError, GitSecurityError } from "./git.js";

const execFileAsync = promisify(execFile);

export type PrCheckStatus = "passing" | "pending" | "failing" | "none";

export interface PrCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export type PrCommandRunner = (
  bin: string,
  args: string[],
  cwd: string
) => Promise<PrCommandResult>;

export interface BranchPrInfo {
  number: number;
  url: string;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED" | string;
  isDraft: boolean;
  mergeable: string;
  headRefOid?: string;
  headRefName: string;
  baseRefName: string;
  checkStatus: PrCheckStatus;
  failingChecks: string[];
  totalChecks: number;
  passedChecks: number;
}

export interface PublishPrResult {
  created: boolean;
  branch: string;
  pr: BranchPrInfo;
}

export interface MergePrResult {
  status: "merged" | "auto_merge_enabled" | "pending";
  branch: string;
  pr: BranchPrInfo;
  message: string;
}

const PR_EXTRA_BLOCKED_ENV: readonly RegExp[] = [
  /^GH_TOKEN$/i,
  /^GITHUB_TOKEN$/i,
  /^GH_ENTERPRISE_TOKEN$/i,
  /^GITHUB_ENTERPRISE_TOKEN$/i,
  /^HUB_GITHUB_READ_TOKEN$/i,
  /^HUB_DROP_GITHUB_TOKEN$/i
];

export const defaultRunPrCmd: PrCommandRunner = async (bin, args, cwd) => {
  const env: NodeJS.ProcessEnv = {
    ...scrubPersonalEnv(process.env, PR_EXTRA_BLOCKED_ENV),
    GH_PROMPT_DISABLED: "1",
    GIT_TERMINAL_PROMPT: "0"
  };
  try {
    const res = await execFileAsync(bin, args, {
      cwd,
      env,
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024
    });
    return { stdout: res.stdout, stderr: res.stderr, exitCode: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string; message?: string };
    return {
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? e.message ?? "Command failed",
      exitCode: typeof e.code === "number" ? e.code : 1
    };
  }
};

export function isPersonalGithubRemote(remoteUrl: string, expectedUser: string): boolean {
  const user = expectedUser.trim().toLowerCase();
  if (!user) return true;
  const lower = remoteUrl.trim().toLowerCase();
  const escaped = user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`github\\.com[:/]${escaped}/`).test(lower);
}

export async function verifyPersonalGithubUser(
  expectedUser: string,
  runCmd: PrCommandRunner = defaultRunPrCmd,
  cwd = process.cwd()
): Promise<string> {
  const res = await runCmd("gh", ["api", "user", "--jq", ".login"], cwd);
  const login = res.stdout.trim();
  if (res.exitCode !== 0 || !login) {
    throw new GitSecurityError(
      `GitHub CLI is not authenticated for ${expectedUser}. Run \`gh auth login\` on the hub host.`
    );
  }
  if (expectedUser.trim() && login.toLowerCase() !== expectedUser.trim().toLowerCase()) {
    throw new GitSecurityError(
      `Refused: gh is logged in as "${login}", expected personal account "${expectedUser}".`
    );
  }
  return login;
}

export async function assertSafePrRepoAndBranch(
  cwd: string,
  expectedUser: string,
  runCmd: PrCommandRunner = defaultRunPrCmd
): Promise<{ branch: string; remoteUrl: string }> {
  const branchRes = await runCmd("git", ["rev-parse", "--abbrev-ref", "HEAD"], cwd);
  const branch = branchRes.stdout.trim();
  if (branchRes.exitCode !== 0 || !branch || branch === "HEAD") {
    throw new GitError(400, "Switch to a named feature branch before opening a pull request.");
  }
  if (branch === "main" || branch === "master") {
    throw new GitError(400, `Direct PR/push operations from "${branch}" are blocked; use a feature branch.`);
  }

  const remoteRes = await runCmd("git", ["remote", "get-url", "origin"], cwd);
  const remoteUrl = remoteRes.stdout.trim();
  if (remoteRes.exitCode !== 0 || !remoteUrl) {
    throw new GitError(400, "No `origin` git remote is configured for this repository.");
  }
  if (!isPersonalGithubRemote(remoteUrl, expectedUser)) {
    throw new GitSecurityError(
      `Refused: remote "${remoteUrl}" does not belong to personal account "${expectedUser}".`
    );
  }
  return { branch, remoteUrl };
}

interface RawCheckItem {
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string;
  state?: string;
}

export function summarizeCheckRollup(rollup: unknown): {
  checkStatus: PrCheckStatus;
  failingChecks: string[];
  totalChecks: number;
  passedChecks: number;
} {
  if (!Array.isArray(rollup) || rollup.length === 0) {
    return { checkStatus: "none", failingChecks: [], totalChecks: 0, passedChecks: 0 };
  }
  const failingChecks: string[] = [];
  let passedChecks = 0;
  let pendingChecks = 0;

  for (const entry of rollup) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as RawCheckItem;
    const label = (item.name || item.context || "check").trim();
    const state = (item.state || "").toUpperCase();
    const status = (item.status || "").toUpperCase();
    const conclusion = (item.conclusion || "").toUpperCase();

    if (state) {
      if (state === "SUCCESS") passedChecks += 1;
      else if (state === "FAILURE" || state === "ERROR") failingChecks.push(label);
      else pendingChecks += 1;
      continue;
    }

    if (status && status !== "COMPLETED") {
      pendingChecks += 1;
      continue;
    }

    if (conclusion === "SUCCESS" || conclusion === "NEUTRAL" || conclusion === "SKIPPED") {
      passedChecks += 1;
    } else if (
      conclusion === "FAILURE" ||
      conclusion === "TIMED_OUT" ||
      conclusion === "CANCELLED" ||
      conclusion === "ACTION_REQUIRED" ||
      conclusion === "STARTUP_FAILURE" ||
      conclusion === "STALE"
    ) {
      failingChecks.push(label);
    } else {
      pendingChecks += 1;
    }
  }

  const totalChecks = passedChecks + failingChecks.length + pendingChecks;
  if (totalChecks === 0) {
    return { checkStatus: "none", failingChecks: [], totalChecks: 0, passedChecks: 0 };
  }
  const checkStatus: PrCheckStatus =
    failingChecks.length > 0 ? "failing" : pendingChecks > 0 ? "pending" : "passing";
  return { checkStatus, failingChecks, totalChecks, passedChecks };
}

function parsePrJson(raw: string): BranchPrInfo {
  const data = JSON.parse(raw) as {
    number: number;
    url: string;
    title: string;
    state: string;
    isDraft?: boolean;
    mergeable?: string;
    headRefOid?: string;
    headRefName?: string;
    baseRefName?: string;
    statusCheckRollup?: unknown;
  };
  const summary = summarizeCheckRollup(data.statusCheckRollup);
  return {
    number: data.number,
    url: data.url,
    title: data.title,
    state: data.state,
    isDraft: Boolean(data.isDraft),
    mergeable: data.mergeable ?? "UNKNOWN",
    ...(data.headRefOid ? { headRefOid: data.headRefOid } : {}),
    headRefName: data.headRefName ?? "",
    baseRefName: data.baseRefName ?? "main",
    ...summary
  };
}

const PR_VIEW_FIELDS =
  "number,url,title,state,isDraft,mergeable,headRefOid,headRefName,baseRefName,statusCheckRollup";

export async function getBranchPrStatus(
  cwd: string,
  expectedUser: string,
  runCmd: PrCommandRunner = defaultRunPrCmd
): Promise<{ branch: string; pr: BranchPrInfo | null }> {
  const { branch } = await assertSafePrRepoAndBranch(cwd, expectedUser, runCmd);
  const viewRes = await runCmd("gh", ["pr", "view", branch, "--json", PR_VIEW_FIELDS], cwd);
  if (viewRes.exitCode !== 0) {
    const errText = `${viewRes.stderr}\n${viewRes.stdout}`;
    if (/no pull requests? found/i.test(errText)) {
      return { branch, pr: null };
    }
    throw new GitError(502, `Could not inspect PR status: ${viewRes.stderr.trim() || viewRes.stdout.trim()}`);
  }
  return { branch, pr: parsePrJson(viewRes.stdout) };
}

/** A pull request by number, read-only: for a status chip whose worktree is already gone. */
export async function getPrByNumber(
  cwd: string,
  prNumber: number,
  runCmd: PrCommandRunner = defaultRunPrCmd
): Promise<BranchPrInfo | null> {
  const viewRes = await runCmd("gh", ["pr", "view", String(prNumber), "--json", PR_VIEW_FIELDS], cwd);
  if (viewRes.exitCode !== 0) {
    if (/no pull requests? found|could not resolve/i.test(`${viewRes.stderr}\n${viewRes.stdout}`)) return null;
    throw new GitError(502, `Could not inspect PR #${prNumber}: ${viewRes.stderr.trim() || viewRes.stdout.trim()}`);
  }
  return parsePrJson(viewRes.stdout);
}

export async function publishBranchPr(
  cwd: string,
  opts: {
    expectedUser: string;
    title?: string;
    body?: string;
    draft?: boolean;
    runCmd?: PrCommandRunner;
  }
): Promise<PublishPrResult> {
  const runCmd = opts.runCmd ?? defaultRunPrCmd;
  await verifyPersonalGithubUser(opts.expectedUser, runCmd, cwd);
  const { branch } = await assertSafePrRepoAndBranch(cwd, opts.expectedUser, runCmd);

  const pushRes = await runCmd(
    "git",
    ["push", "-u", "origin", `refs/heads/${branch}:refs/heads/${branch}`],
    cwd
  );
  if (pushRes.exitCode !== 0) {
    throw new GitError(502, `git push failed: ${pushRes.stderr.trim() || pushRes.stdout.trim()}`);
  }

  const existing = await getBranchPrStatus(cwd, opts.expectedUser, runCmd);
  if (existing.pr && existing.pr.state === "OPEN") {
    return { created: false, branch, pr: existing.pr };
  }

  let title = opts.title?.trim();
  if (!title) {
    const logRes = await runCmd("git", ["log", "-1", "--pretty=%s"], cwd);
    title = logRes.stdout.trim() || branch;
  }
  const body = opts.body?.trim() || `Opened from Luka Hub on \`${branch}\`.`;
  const createArgs = ["pr", "create", "--head", branch, "--title", title, "--body", body];
  if (opts.draft) createArgs.push("--draft");
  const createRes = await runCmd("gh", createArgs, cwd);
  if (createRes.exitCode !== 0) {
    throw new GitError(502, `gh pr create failed: ${createRes.stderr.trim() || createRes.stdout.trim()}`);
  }

  const created = await getBranchPrStatus(cwd, opts.expectedUser, runCmd);
  if (!created.pr) {
    throw new GitError(502, "Pull request was created but could not be read back.");
  }
  return { created: true, branch, pr: created.pr };
}

export async function mergeBranchPr(
  cwd: string,
  opts: {
    expectedUser: string;
    prNumber?: number;
    reviewed?: { head: string; base: string; checks: string };
    waitForChecks?: boolean;
    runCmd?: PrCommandRunner;
  }
): Promise<MergePrResult> {
  const runCmd = opts.runCmd ?? defaultRunPrCmd;
  await verifyPersonalGithubUser(opts.expectedUser, runCmd, cwd);
  const { branch } = await assertSafePrRepoAndBranch(cwd, opts.expectedUser, runCmd);

  let pr: BranchPrInfo | null = null;
  if (opts.prNumber) {
    const viewRes = await runCmd(
      "gh",
      ["pr", "view", String(opts.prNumber), "--json", PR_VIEW_FIELDS],
      cwd
    );
    if (viewRes.exitCode !== 0) {
      throw new GitError(404, `Pull request #${opts.prNumber} not found.`);
    }
    pr = parsePrJson(viewRes.stdout);
  } else {
    pr = (await getBranchPrStatus(cwd, opts.expectedUser, runCmd)).pr;
  }

  if (!pr || pr.state !== "OPEN") {
    throw new GitError(404, "No open pull request found for this branch.");
  }

  // A Calm review is bound to the head and merge mode the user confirmed.
  // Recheck after verifying the personal account and repository, then pin the
  // GitHub write too. Clients predating this guard keep their existing API.
  const review = opts.reviewed;
  if (review !== undefined && (
    !review || !/^[0-9a-f]{40}$/i.test(review.head) || pr.headRefOid !== review.head ||
    pr.number !== opts.prNumber || pr.headRefName !== branch || pr.baseRefName !== review.base ||
    pr.isDraft || pr.mergeable !== "MERGEABLE" || pr.checkStatus !== review.checks ||
    (pr.checkStatus !== "passing" && pr.checkStatus !== "pending")
  )) {
    throw new GitError(409, "The pull request or checks changed. Reopen the review before merging.");
  }
  const pin = review ? ["--match-head-commit", review.head] : [];
  if (pr.checkStatus === "failing") {
    throw new GitError(
      409,
      `Checks failing on PR #${pr.number}: ${pr.failingChecks.join(", ") || "CI failed"}`
    );
  }

  const enableAutoMerge = () =>
    runCmd("gh", ["pr", "merge", String(pr.number), "--squash", "--delete-branch", "--auto", ...pin], cwd);

  // Right after `gh pr create` GitHub has not registered the checks yet ("none"), so a
  // required check (branch protection) would refuse a direct merge: hand it to auto-merge.
  if ((pr.checkStatus === "pending" || pr.checkStatus === "none") && opts.waitForChecks !== false) {
    const autoRes = await enableAutoMerge();
    if (autoRes.exitCode === 0) {
      return {
        status: "auto_merge_enabled",
        branch,
        pr,
        message: `Checks are running on PR #${pr.number}; auto-merge (squash) is enabled.`
      };
    }
    // "none" and auto-merge refused (no required checks: the PR is already clean): merge now.
    if (pr.checkStatus === "pending") {
      return {
        status: "pending",
        branch,
        pr,
        message: `Checks are still running on PR #${pr.number}. Try Merge again once checks pass.`
      };
    }
  }

  const mergeRes = await runCmd(
    "gh",
    ["pr", "merge", String(pr.number), "--squash", "--delete-branch", ...pin],
    cwd
  );
  if (mergeRes.exitCode !== 0) {
    const why = mergeRes.stderr.trim() || mergeRes.stdout.trim();
    // A branch policy (required check or review) refuses the merge: leave it to auto-merge.
    if (!review && /base branch policy|not mergeable|required status check/i.test(why) && opts.waitForChecks !== false) {
      const autoRes = await enableAutoMerge();
      if (autoRes.exitCode === 0) {
        return {
          status: "auto_merge_enabled",
          branch,
          pr,
          message: `PR #${pr.number} waits for its required checks; auto-merge (squash) is enabled.`
        };
      }
    }
    throw new GitError(502, `gh pr merge failed: ${why}`);
  }

  await runCmd("git", ["fetch", "origin", pr.baseRefName || "main"], cwd).catch(() => undefined);
  return {
    status: "merged",
    branch,
    pr: { ...pr, state: "MERGED" },
    message: `PR #${pr.number} squash-merged and branch deleted.`
  };
}
