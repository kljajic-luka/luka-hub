import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isolated, personalEnv, scopeFor } from "./kickoffTurns.js";

type Reading = { state: "ready" | "missing" | "blocked" | "unknown"; email?: string; expires?: number };
type Options = {
  home: string; dir: string; bin: string; stateDir: string;
  read?: () => Promise<Reading>;
  login?: (cwd: string) => ChildProcessWithoutNullStreams;
};
type Attempt = {
  owner: string; id: string; child: ChildProcessWithoutNullStreams;
  url?: string; sent?: boolean; timer?: NodeJS.Timeout;
};

export function parseStatus(exit: number, stdout: string, dir: string): Reading {
  try {
    const a = JSON.parse(stdout);
    if (a.configDirectory !== dir || a.apiProvider !== "firstParty") return { state: "blocked" };
    if (exit === 1 && a.loggedIn === false && a.authMethod === "none") return { state: "missing" };
    if (exit !== 0 || a.loggedIn !== true) return { state: "unknown" };
    if (a.authMethod !== "claude.ai" || !["pro", "max"].includes(a.subscriptionType) ||
      typeof a.email !== "string" || !/^[^@\s]+@[^@\s]+$/.test(a.email)) return { state: "blocked" };
    const expires = Date.parse(a.loginExpiresAt);
    return { state: "ready", email: a.email, expires: Number.isFinite(expires) ? expires : undefined };
  } catch { return { state: "unknown" }; }
}

export function loginLink(output: string) {
  // Never follow an arbitrary link from a CLI error. Preserve the opaque query exactly.
  return output.match(/(?:^|\s)(https:\/\/claude\.ai\/oauth\/authorize\?[A-Za-z0-9._~%=&+-]+)\s/)?.[1];
}

export class ClaudeConnection {
  private attempt?: Attempt;
  private failure?: string;
  private rejected = false;
  private lastAllowed: boolean | null = null;
  private reading?: Promise<Reading>;
  private readonly pin: string;
  constructor(private opts: Options) {
    this.pin = path.join(opts.stateDir, "claude-personal.scope");
  }

  private env() {
    const { home, dir } = this.opts;
    if (dir !== path.join(home, ".claude-personal") || fs.realpathSync(dir) !== dir) throw new Error("Invalid personal directory");
    return personalEnv({ ...process.env, HOME: home, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" });
  }

  private check() {
    if (!this.reading) {
      this.reading = isolated(async cwd => {
        const env = this.env();
        if (this.opts.read) return this.opts.read();
        return new Promise<Reading>(resolve => {
          execFile(this.opts.bin, ["auth", "status", "--json"], { cwd, env, timeout: 4000, maxBuffer: 32768 },
            (err, stdout) => resolve(parseStatus(err ? Number(err.code) : 0, stdout, this.opts.dir))).stdin?.end();
        });
      }).catch((): Reading => ({ state: "unknown" })).finally(() => { this.reading = undefined; });
    }
    return this.reading;
  }

  reject() {
    this.rejected = true;
    this.lastAllowed = false;
  }
  stop() { if (this.attempt) this.end(this.attempt, "cancelled"); }

  readySync(): boolean {
    if (this.rejected || this.attempt) return false;
    if (!fs.existsSync(this.pin)) return false;
    return this.lastAllowed !== false;
  }

  async status(owner = ""): Promise<{state: string; email?: string; failure?: string; expires?: number; id?: string; sent?: boolean; url?: string}> {
    const a = this.attempt;
    if (a) return { state: "waiting", ...(owner === a.owner ? { id: a.id, sent: !!a.sent, url: a.url } : {}) };
    const r = await this.check();
    if (this.attempt) return this.status(owner);
    if (r.state !== "ready" || !r.email) {
      this.lastAllowed = false;
      return { state: r.state, failure: this.failure };
    }
    if (this.rejected || (r.expires !== undefined && r.expires <= Date.now())) {
      this.lastAllowed = false;
      return { state: "missing", failure: this.failure };
    }
    const scope = scopeFor("claude", r.email, "subscription");
    try {
      if (fs.readFileSync(this.pin, "utf8") !== scope) {
        this.lastAllowed = false;
        return { state: "blocked" };
      }
    } catch (e) {
      this.lastAllowed = false;
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") return { state: "unknown" };
      return { state: "confirm", email: r.email };
    }
    this.lastAllowed = true;
    return { state: "ready", expires: r.expires, failure: this.failure };
  }

  async scope() {
    if (!await this.allowed()) return null;
    return fs.readFileSync(this.pin, "utf8");
  }

  async allowed() { return (await this.status()).state === "ready"; }

  private end(a: Attempt, failure?: string) {
    if (a !== this.attempt) return;
    clearTimeout(a.timer);
    this.failure = failure;
    this.attempt = undefined;
    this.reading = undefined;
    if (!failure) {
      this.rejected = false;
      this.lastAllowed = null;
    }
    a.url = undefined;
    if (a.child.exitCode === null && a.child.signalCode === null) a.child.kill("SIGKILL");
  }

  private async begin(owner: string) {
    await isolated(async cwd => {
      if (this.attempt) return;
      const env = this.env();
      // The CLI opens the default browser on macOS. For a remote login prevent
      // Launch Services from opening a second browser on the host.
      const child = this.opts.login?.(cwd) ?? spawn("/usr/bin/sandbox-exec", [
        "-p", '(version 1)(allow default)(deny process-exec (literal "/usr/bin/open"))',
        this.opts.bin, "auth", "login", "--claudeai"
      ], { cwd, env: { ...env, BROWSER: "/usr/bin/false" } });
      const a: Attempt = { owner, child, id: randomUUID() };
      this.attempt = a;
      this.failure = undefined;
      a.timer = setTimeout(() => this.end(a, "timeout"), 300_000);
      child.stdin.on("error", () => this.end(a, "failed"));
      child.stderr.resume();
      let buffer = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        if (a !== this.attempt || a.url) return;
        if (a.sent) {
          if (/paste code|invalid code|incorrect code/i.test(chunk)) this.end(a, "failed");
          return;
        }
        buffer += chunk;
        if (buffer.length > 8192) return this.end(a, "failed");
        a.url = loginLink(buffer);
        if (a.url) buffer = "";
      });
      await new Promise<void>(resolve => {
        child.once("error", () => this.end(a, "failed"));
        child.once("close", code => { this.end(a, code === 0 ? undefined : "failed"); resolve(); });
      });
    });
  }

  async act(owner: string, action: string, value?: string, id?: string) {
    if (action === "confirm" && !this.attempt) {
      const r = await this.check();
      if (!this.attempt && r.email && r.email === value && r.state === "ready") {
        fs.writeFileSync(this.pin, scopeFor("claude", r.email, "subscription"), { flag: "wx", mode: 0o600 });
      }
    }
    if (action === "start" && !this.attempt) {
      const s = await this.status();
      if (!this.attempt && ["ready", "missing", "blocked", "confirm"].includes(s.state)) {
        void this.begin(owner).catch(() => { this.failure = "failed"; });
      }
    }
    const a = this.attempt;
    if (a && a.owner === owner && a.id === id) {
      if (action === "cancel") this.end(a, "cancelled");
      if (action === "code" && a.url && !a.sent && typeof value === "string" && /^[\x21-\x7e]{4,2048}$/.test(value)) {
        a.sent = true;
        a.url = undefined;
        a.child.stdin.write(value + "\n");
      }
    }
    return this.status(owner);
  }
}
