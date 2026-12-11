import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { scrubPersonalEnv } from "@luka-ai-hub/core";
import {
  defaultRunPrCmd,
  mergeBranchPr,
  publishBranchPr,
  type PrCommandRunner
} from "../gitPr.js";
import {
  buildDefaultRepoResearchReadme,
  validateRepoResearchReadme
} from "./decisions.js";
import { indexRowFor, installReportFolder, LIBRARY } from "./library.js";
import type { ResearchPrStatus, ResearchRunRecord } from "./store.js";

const execFileAsync = promisify(execFile);

/**
 * Commits a landed research folder on `docs/research-<area>-<topic>` in a temporary
 * worktree, opens a docs-only PR via `gitPr.ts`, and enables squash auto-merge (ADR 0044,
 * decision 10). Never touches the live checkout's working tree or `main`.
 */

export interface ResearchPrResult {
  branch: string;
  prNumber: number;
  prUrl: string;
  status: ResearchPrStatus;
}

async function gitLocal(
  repoDir: string,
  args: string[],
  envExtra: Record<string, string> = {}
): Promise<{ stdout: string; stderr: string; code: number }> {
  const env: NodeJS.ProcessEnv = {
    ...scrubPersonalEnv(process.env),
    GIT_TERMINAL_PROMPT: "0",
    ...envExtra
  };
  try {
    const res = await execFileAsync("git", args, { cwd: repoDir, env, timeout: 60_000 });
    return { stdout: res.stdout, stderr: res.stderr, code: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string; message?: string };
    return {
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? e.message ?? "git failed",
      code: typeof e.code === "number" ? e.code : 1
    };
  }
}

async function mustGit(repoDir: string, args: string[], envExtra: Record<string, string> = {}): Promise<string> {
  const res = await gitLocal(repoDir, args, envExtra);
  if (res.code !== 0) {
    throw new Error(`git ${args.slice(0, 3).join(" ")} failed: ${(res.stderr || res.stdout).trim()}`);
  }
  return res.stdout.trim();
}

async function commitIdentityEnv(repoDir: string): Promise<Record<string, string>> {
  const name = (await gitLocal(repoDir, ["config", "user.name"])).stdout.trim() || "Luka Hub";
  const email = (await gitLocal(repoDir, ["config", "user.email"])).stdout.trim() || "hub@local.invalid";
  return {
    GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: name,
    GIT_COMMITTER_EMAIL: email
  };
}

async function resolveBaseRef(repoDir: string): Promise<string> {
  if ((await gitLocal(repoDir, ["rev-parse", "--verify", "refs/remotes/origin/main"])).code === 0) {
    return "origin/main";
  }
  if ((await gitLocal(repoDir, ["rev-parse", "--verify", "refs/heads/main"])).code === 0) {
    return "main";
  }
  return "HEAD";
}

async function refExists(repoDir: string, ref: string): Promise<boolean> {
  return (await gitLocal(repoDir, ["rev-parse", "--verify", ref])).code === 0;
}

async function pickDocsBranch(repoDir: string, baseSlug: string): Promise<string> {
  let candidate = baseSlug;
  for (let n = 2; n < 50; n += 1) {
    const local = await refExists(repoDir, `refs/heads/${candidate}`);
    const remote = await refExists(repoDir, `refs/remotes/origin/${candidate}`);
    if (!local && !remote) return candidate;
    candidate = `${baseSlug}-${n}`;
  }
  return `${baseSlug}-${randomBytes(2).toString("hex")}`;
}

export async function publishResearchDocsPr(input: {
  repoRoot: string;
  stagedDir: string;
  run: ResearchRunRecord;
  worktreeParentDir: string;
  expectedGithubUser: string;
  readmeMarkdown?: string | null;
  areas?: readonly string[];
  runCmd?: PrCommandRunner;
}): Promise<ResearchPrResult> {
  const runCmd = input.runCmd ?? defaultRunPrCmd;
  await gitLocal(input.repoRoot, ["fetch", "origin", "main"]).catch(() => undefined);
  const baseRef = await resolveBaseRef(input.repoRoot);
  const branch = await pickDocsBranch(input.repoRoot, `docs/research-${input.run.area}-${input.run.topic}`);
  const worktreeDir = path.join(input.worktreeParentDir, `wt-${randomBytes(3).toString("hex")}`);
  fs.mkdirSync(input.worktreeParentDir, { recursive: true });

  await mustGit(input.repoRoot, ["worktree", "add", "--quiet", "-b", branch, worktreeDir, baseRef]);
  try {
    const folder = path.basename(input.stagedDir);
    const day = /^\d{4}-\d{2}-\d{2}/.exec(folder)?.[0] ?? new Date().toISOString().slice(0, 10);
    const readmeFile = path.join(worktreeDir, LIBRARY, "README.md");
    if (!fs.existsSync(readmeFile)) {
      fs.mkdirSync(path.dirname(readmeFile), { recursive: true });
      const drafted =
        input.readmeMarkdown && validateRepoResearchReadme(input.readmeMarkdown, input.run.area)
          ? input.readmeMarkdown
          : buildDefaultRepoResearchReadme(path.basename(input.repoRoot), [
              ...(input.areas ?? []),
              input.run.area
            ]);
      fs.writeFileSync(readmeFile, drafted, "utf8");
    }

    installReportFolder(worktreeDir, input.stagedDir, indexRowFor(input.run, folder, day));

    const identity = await commitIdentityEnv(input.repoRoot);
    await mustGit(worktreeDir, ["add", LIBRARY], identity);
    await mustGit(worktreeDir, ["commit", "--quiet", "-m", `docs(research): add ${folder}`], identity);

    const body = [
      `Adds Deep Research report **${input.run.title}** (\`${LIBRARY}/${folder}\`, depth: \`${input.run.depth}\`, sent by \`${input.run.sentBy}\`).`,
      "",
      `- Claims parsed: ${input.run.claimsCount ?? 0}${input.run.claimsError ? ` (${input.run.claimsError})` : ""}`,
      input.run.chatUrl ? `- Gemini chat: ${input.run.chatUrl}` : "- Gemini chat: not recorded",
      "",
      "Opened automatically by Luka Hub (ADR 0044, docs-only PR)."
    ].join("\n");

    const published = await publishBranchPr(worktreeDir, {
      expectedUser: input.expectedGithubUser,
      title: `docs(research): ${input.run.title}`,
      body,
      runCmd
    });
    const merged = await mergeBranchPr(worktreeDir, {
      expectedUser: input.expectedGithubUser,
      prNumber: published.pr.number,
      waitForChecks: true,
      runCmd
    });
    const status: ResearchPrStatus =
      merged.status === "merged"
        ? "merged"
        : merged.status === "auto_merge_enabled"
          ? "auto_merge"
          : "open";
    return {
      branch,
      prNumber: published.pr.number,
      prUrl: published.pr.url,
      status
    };
  } finally {
    await gitLocal(input.repoRoot, ["worktree", "remove", "--force", worktreeDir]);
    await gitLocal(input.repoRoot, ["worktree", "prune"]);
    await gitLocal(input.repoRoot, ["branch", "-D", branch]).catch(() => undefined);
  }
}

export async function publishResearchDecisionPr(input: {
  repoRoot: string;
  run: ResearchRunRecord;
  updatedLedgerText: string;
  worktreeParentDir: string;
  expectedGithubUser: string;
  runCmd?: PrCommandRunner;
}): Promise<ResearchPrResult> {
  if (!input.run.folder) {
    throw new Error("Research run has no landed folder yet");
  }
  const runCmd = input.runCmd ?? defaultRunPrCmd;
  await gitLocal(input.repoRoot, ["fetch", "origin"]).catch(() => undefined);
  const baseRef = await resolveBaseRef(input.repoRoot);
  const ledgerRel = `${LIBRARY}/${input.run.folder}/ledger.md`;
  const onBase =
    (await gitLocal(input.repoRoot, ["cat-file", "-e", `${baseRef}:${ledgerRel}`])).code === 0;
  const worktreeDir = path.join(input.worktreeParentDir, `wt-${randomBytes(3).toString("hex")}`);
  fs.mkdirSync(input.worktreeParentDir, { recursive: true });

  const reuseOpenBranch =
    !onBase &&
    Boolean(input.run.prBranch) &&
    (await refExists(input.repoRoot, `refs/remotes/origin/${input.run.prBranch}`));

  const branch = reuseOpenBranch
    ? input.run.prBranch!
    : await pickDocsBranch(input.repoRoot, `docs/research-${input.run.area}-${input.run.topic}-decisions`);

  if (reuseOpenBranch) {
    await mustGit(input.repoRoot, [
      "worktree",
      "add",
      "--quiet",
      "-B",
      branch,
      worktreeDir,
      `refs/remotes/origin/${branch}`
    ]);
  } else {
    await mustGit(input.repoRoot, ["worktree", "add", "--quiet", "-b", branch, worktreeDir, baseRef]);
  }

  try {
    const ledgerAbs = path.join(worktreeDir, ledgerRel);
    if (!fs.existsSync(ledgerAbs)) {
      throw new Error(`${ledgerRel} not found on ${reuseOpenBranch ? branch : baseRef}`);
    }
    fs.writeFileSync(ledgerAbs, input.updatedLedgerText, "utf8");

    const identity = await commitIdentityEnv(input.repoRoot);
    await mustGit(worktreeDir, ["add", ledgerRel], identity);
    const diffCheck = await gitLocal(worktreeDir, ["diff", "--cached", "--quiet"]);
    if (diffCheck.code === 0) {
      return {
        branch,
        prNumber: input.run.prNumber ?? 0,
        prUrl: input.run.prUrl ?? "",
        status: input.run.prStatus ?? "open"
      };
    }

    await mustGit(
      worktreeDir,
      ["commit", "--quiet", "-m", `docs(research): record decisions for ${input.run.folder}`],
      identity
    );

    if (reuseOpenBranch && input.run.prNumber && input.run.prUrl) {
      const pushRes = await runCmd(
        "git",
        ["push", "-u", "origin", `refs/heads/${branch}:refs/heads/${branch}`],
        worktreeDir
      );
      if (pushRes.exitCode !== 0) {
        throw new Error(`git push failed: ${(pushRes.stderr || pushRes.stdout).trim()}`);
      }
      return {
        branch,
        prNumber: input.run.prNumber,
        prUrl: input.run.prUrl,
        status: input.run.prStatus ?? "open"
      };
    }

    const published = await publishBranchPr(worktreeDir, {
      expectedUser: input.expectedGithubUser,
      title: `docs(research): record decisions for ${input.run.folder}`,
      body: `Records Adopt / Park / Reject ledger decisions for **${input.run.title}** (\`${ledgerRel}\`).`,
      runCmd
    });
    const merged = await mergeBranchPr(worktreeDir, {
      expectedUser: input.expectedGithubUser,
      prNumber: published.pr.number,
      waitForChecks: true,
      runCmd
    });
    const status: ResearchPrStatus =
      merged.status === "merged"
        ? "merged"
        : merged.status === "auto_merge_enabled"
          ? "auto_merge"
          : "open";
    return {
      branch,
      prNumber: published.pr.number,
      prUrl: published.pr.url,
      status
    };
  } finally {
    await gitLocal(input.repoRoot, ["worktree", "remove", "--force", worktreeDir]);
    await gitLocal(input.repoRoot, ["worktree", "prune"]);
    await gitLocal(input.repoRoot, ["branch", "-D", branch]).catch(() => undefined);
  }
}
