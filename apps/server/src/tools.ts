import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { scrubPersonalEnv } from "@luka-ai-hub/core";

const execFileAsync = promisify(execFile);

export type ToolHealthStatus = "ok" | "blocked" | "unauthenticated" | "unconfigured" | "missing";

export interface GhToolStatus {
  id: "gh";
  name: string;
  installed: boolean;
  status: ToolHealthStatus;
  expectedAccount: string;
  activeAccount: string | null;
  accounts: string[];
  version: string | null;
  detail: string;
}

export interface CloudflareToolStatus {
  id: "cloudflare";
  name: string;
  cliInstalled: boolean;
  mcpConfigured: boolean;
  authConfigured: boolean;
  status: ToolHealthStatus;
  version: string | null;
  mcpUrl: string | null;
  detail: string;
}

export interface GitToolStatus {
  id: "git";
  name: string;
  installed: boolean;
  status: ToolHealthStatus;
  userName: string | null;
  userEmail: string | null;
  version: string | null;
  detail: string;
}

export interface PersonalToolsSnapshot {
  checkedAt: string;
  gh: GhToolStatus;
  cloudflare: CloudflareToolStatus;
  git: GitToolStatus;
}

export type ExecFileLike = (
  command: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; timeout: number }
) => Promise<{ stdout: string; stderr: string; exitCode: number }>;

const defaultExecFile: ExecFileLike = async (command, args, options) => {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      env: options.env,
      timeout: options.timeout,
      maxBuffer: 1024 * 1024
    });
    return { stdout: String(stdout), stderr: String(stderr), exitCode: 0 };
  } catch (err) {
    const e = err as {
      stdout?: string;
      stderr?: string;
      code?: number | string;
      message?: string;
    };
    const exitCode = e.code === "ENOENT" ? 127 : typeof e.code === "number" ? e.code : 1;
    return {
      stdout: typeof e.stdout === "string" ? e.stdout : "",
      stderr: typeof e.stderr === "string" ? e.stderr : (e.message ?? ""),
      exitCode
    };
  }
};

const COMPANY_IDENTITY_PATTERN = /hireai|nebcore|nebguard/i;

export function parseGhAuthAccounts(output: string): {
  accounts: string[];
  activeAccount: string | null;
} {
  const accounts: string[] = [];
  let activeAccount: string | null = null;
  let lastSeenAccount: string | null = null;

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    const accountMatch = line.match(/Logged in to [^\s]+ account ([^\s(]+)/i);
    if (accountMatch) {
      const account = accountMatch[1].trim();
      if (!accounts.includes(account)) accounts.push(account);
      lastSeenAccount = account;
      if (!activeAccount) activeAccount = account;
      continue;
    }
    const activeMatch = line.match(/Active account:\s*(true|false)/i);
    if (activeMatch && activeMatch[1].toLowerCase() === "true" && lastSeenAccount) {
      activeAccount = lastSeenAccount;
    }
  }

  return { accounts, activeAccount };
}

export interface PersonalToolsMonitorOptions {
  expectedGithubUser?: string;
  cloudflareMcpUrl?: string;
  personalGitName?: string;
  personalGitEmail?: string;
  ttlMs?: number;
  execFileFn?: ExecFileLike;
  baseEnv?: NodeJS.ProcessEnv;
  wranglerConfigPaths?: string[];
}

export class PersonalToolsMonitor {
  private readonly expectedGithubUser: string;
  private readonly cloudflareMcpUrl?: string;
  private readonly personalGitName?: string;
  private readonly personalGitEmail?: string;
  private readonly ttlMs: number;
  private readonly execFileFn: ExecFileLike;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly wranglerConfigPaths: string[];

  private cache: { expiresAt: number; snapshot: PersonalToolsSnapshot } | null = null;

  constructor(options: PersonalToolsMonitorOptions = {}) {
    this.expectedGithubUser = options.expectedGithubUser || "kljajic-luka";
    this.cloudflareMcpUrl = options.cloudflareMcpUrl || undefined;
    this.personalGitName = options.personalGitName || undefined;
    this.personalGitEmail = options.personalGitEmail || undefined;
    this.ttlMs = options.ttlMs ?? 30_000;
    this.execFileFn = options.execFileFn ?? defaultExecFile;
    this.baseEnv = options.baseEnv ?? process.env;
    const home = os.homedir();
    this.wranglerConfigPaths = options.wranglerConfigPaths ?? [
      path.join(home, ".wrangler", "config", "default.toml"),
      path.join(home, ".config", ".wrangler", "config", "default.toml")
    ];
  }

  invalidateCache(): void {
    this.cache = null;
  }

  async getStatus(forceRefresh = false): Promise<PersonalToolsSnapshot> {
    const now = Date.now();
    if (!forceRefresh && this.cache && now < this.cache.expiresAt) {
      return this.cache.snapshot;
    }

    const cleanEnv = scrubPersonalEnv(this.baseEnv);
    const [gh, cloudflare, git] = await Promise.all([
      this.probeGh(cleanEnv),
      this.probeCloudflare(cleanEnv),
      this.probeGit(cleanEnv)
    ]);

    const snapshot: PersonalToolsSnapshot = {
      checkedAt: new Date(now).toISOString(),
      gh,
      cloudflare,
      git
    };
    this.cache = { expiresAt: now + this.ttlMs, snapshot };
    return snapshot;
  }

  private async probeGh(env: NodeJS.ProcessEnv): Promise<GhToolStatus> {
    const ghEnv = scrubPersonalEnv(env, [/^GH_ENTERPRISE_TOKEN$/i]);
    const ver = await this.execFileFn("gh", ["--version"], { env: ghEnv, timeout: 4000 });
    if (ver.exitCode === 127 || /ENOENT|not found/i.test(ver.stderr)) {
      return {
        id: "gh",
        name: "GitHub CLI",
        installed: false,
        status: "missing",
        expectedAccount: this.expectedGithubUser,
        activeAccount: null,
        accounts: [],
        version: null,
        detail: "gh binary not found on PATH"
      };
    }

    const version = ver.stdout.split(/\r?\n/)[0]?.trim() || null;
    const auth = await this.execFileFn("gh", ["auth", "status"], { env: ghEnv, timeout: 5000 });
    const combined = `${auth.stdout}\n${auth.stderr}`;
    const { accounts, activeAccount } = parseGhAuthAccounts(combined);

    if (auth.exitCode !== 0 && accounts.length === 0) {
      return {
        id: "gh",
        name: "GitHub CLI",
        installed: true,
        status: "unauthenticated",
        expectedAccount: this.expectedGithubUser,
        activeAccount: null,
        accounts: [],
        version,
        detail: `Not authenticated (run gh auth login as ${this.expectedGithubUser})`
      };
    }

    const matchesExpected =
      activeAccount !== null &&
      activeAccount.toLowerCase() === this.expectedGithubUser.toLowerCase();

    if (!matchesExpected) {
      return {
        id: "gh",
        name: "GitHub CLI",
        installed: true,
        status: "blocked",
        expectedAccount: this.expectedGithubUser,
        activeAccount,
        accounts,
        version,
        detail: `Fail-closed: active gh account "${activeAccount ?? "unknown"}" does not match "${this.expectedGithubUser}"`
      };
    }

    return {
      id: "gh",
      name: "GitHub CLI",
      installed: true,
      status: "ok",
      expectedAccount: this.expectedGithubUser,
      activeAccount,
      accounts,
      version,
      detail: `Authenticated as ${activeAccount}`
    };
  }

  private async probeCloudflare(env: NodeJS.ProcessEnv): Promise<CloudflareToolStatus> {
    const ver = await this.execFileFn("wrangler", ["--version"], { env, timeout: 4000 });
    const cliInstalled = ver.exitCode !== 127 && !/ENOENT|not found/i.test(ver.stderr) && ver.exitCode === 0;
    const version = cliInstalled ? ver.stdout.split(/\r?\n/)[0]?.trim() || null : null;
    const mcpConfigured = Boolean(this.cloudflareMcpUrl?.trim());
    const hasEnvToken = Boolean(env.CLOUDFLARE_API_TOKEN?.trim());
    const hasWranglerConfig = this.wranglerConfigPaths.some((p) => fs.existsSync(p));
    const authConfigured = hasEnvToken || hasWranglerConfig;

    let status: ToolHealthStatus = "missing";
    let detail = "wrangler CLI not installed and CLOUDFLARE_MCP_URL not configured";

    if (cliInstalled && authConfigured) {
      status = "ok";
      detail = mcpConfigured
        ? "wrangler CLI authenticated + Cloudflare MCP configured"
        : "wrangler CLI authenticated";
    } else if (mcpConfigured && !cliInstalled) {
      status = "ok";
      detail = `Cloudflare MCP configured (${this.cloudflareMcpUrl})`;
    } else if (cliInstalled) {
      status = "unconfigured";
      detail = "wrangler CLI installed (run wrangler login or set CLOUDFLARE_API_TOKEN)";
    }

    return {
      id: "cloudflare",
      name: "Cloudflare (wrangler / MCP)",
      cliInstalled,
      mcpConfigured,
      authConfigured,
      status,
      version,
      mcpUrl: this.cloudflareMcpUrl ?? null,
      detail
    };
  }

  private async probeGit(env: NodeJS.ProcessEnv): Promise<GitToolStatus> {
    const ver = await this.execFileFn("git", ["--version"], { env, timeout: 4000 });
    if (ver.exitCode === 127 || /ENOENT|not found/i.test(ver.stderr)) {
      return {
        id: "git",
        name: "Git",
        installed: false,
        status: "missing",
        userName: null,
        userEmail: null,
        version: null,
        detail: "git binary not found"
      };
    }

    const version = ver.stdout.split(/\r?\n/)[0]?.trim() || null;
    const [nameRes, emailRes] = await Promise.all([
      this.execFileFn("git", ["config", "--global", "user.name"], { env, timeout: 3000 }),
      this.execFileFn("git", ["config", "--global", "user.email"], { env, timeout: 3000 })
    ]);

    const userName = this.personalGitName || nameRes.stdout.trim() || null;
    const userEmail = this.personalGitEmail || emailRes.stdout.trim() || null;

    if (
      (userName && COMPANY_IDENTITY_PATTERN.test(userName)) ||
      (userEmail && COMPANY_IDENTITY_PATTERN.test(userEmail))
    ) {
      return {
        id: "git",
        name: "Git",
        installed: true,
        status: "blocked",
        userName,
        userEmail,
        version,
        detail: `Blocked company git identity (${userEmail})`
      };
    }

    if (!userName || !userEmail) {
      return {
        id: "git",
        name: "Git",
        installed: true,
        status: "unconfigured",
        userName,
        userEmail,
        version,
        detail: "Global git user.name / user.email not configured"
      };
    }

    return {
      id: "git",
      name: "Git",
      installed: true,
      status: "ok",
      userName,
      userEmail,
      version,
      detail: `${userName} <${userEmail}>`
    };
  }
}
