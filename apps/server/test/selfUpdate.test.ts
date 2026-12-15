import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { realShell, type Shell } from "../src/autoRun/runner.js";
import { registerUpdateRoutes } from "../src/modules/updates/index.js";
import { BOOT_ID, HubUpdater, RESTART_EXIT_CODE, detectSupervisor, parseSubject, type HubUpdaterOptions } from "../src/selfUpdate.js";
import { readReceipt, readSkipped, updatePaths, writeJson } from "../src/updateReceipt.js";

// No background gc or maintenance in the test repos: a detached `git maintenance` started
// by a fetch kept writing into `.git` while the folder was removed (ENOTEMPTY in CI).
process.env.GIT_CONFIG_COUNT = "2";
process.env.GIT_CONFIG_KEY_0 = "gc.auto";
process.env.GIT_CONFIG_VALUE_0 = "0";
process.env.GIT_CONFIG_KEY_1 = "maintenance.auto";
process.env.GIT_CONFIG_VALUE_1 = "false";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // A temp folder left behind is harmless; a failed cleanup must not fail the test.
    }
  }
});

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
}

function commit(repo: string, file: string, text: string, message: string) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", message);
}

/** A hub checkout on main, and two commits merged on origin since it started. */
function setup(
  opts: { env?: NodeJS.ProcessEnv; npm?: (args: string[]) => number; lockChange?: boolean; waitMs?: number } & Pick<HubUpdaterOptions, "port" | "autoTime" | "now"> = {}
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hub-update-"));
  dirs.push(root);
  const origin = path.join(root, "origin.git");
  const work = path.join(root, "work");
  const other = path.join(root, "other");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, work], { stdio: "ignore" });
  commit(work, "package-lock.json", "{}\n", "chore: start");
  commit(work, ".gitignore", "node_modules/\n.hub/\n", "chore: ignore");
  commit(work, "ops/update-watchdog.mjs", "// the self-check\n", "chore: self-check");
  git(work, "push", "-q", "origin", "HEAD:main");
  fs.mkdirSync(path.join(work, "node_modules"), { recursive: true });
  fs.writeFileSync(path.join(work, "node_modules", ".package-lock.json"), "{}");
  execFileSync("git", ["clone", "-q", origin, other], { stdio: "ignore" });
  commit(other, "apps/web/src/a.ts", "1\n", "Unclip 320 px headers (#40)");
  commit(other, "apps/ios/LukaHub/View.swift", "1\n", "feat(ios): bigger tap targets (#41)");
  if (opts.lockChange) commit(other, "package-lock.json", '{"v":2}\n', "chore(deps): bump");
  git(other, "push", "-q", "origin", "HEAD:main");

  const npmCalls: string[][] = [];
  const shell: Shell = async (cmd, args, o) => {
    if (cmd !== "npm") return realShell(cmd, args, o);
    npmCalls.push(args);
    return { code: opts.npm?.(args) ?? 0, stdout: "", stderr: "" };
  };
  const restarts: number[] = [];
  const state = { busy: [] as string[] };
  /** What each started self-check was told. */
  const checks: Record<string, unknown>[] = [];
  const make = () =>
    new HubUpdater({
      repoDir: work,
      shell,
      env: opts.env ?? { LUKA_HUB_SUPERVISOR: "mac-app" },
      busy: () => state.busy,
      restart: (code) => restarts.push(code),
      startCheck: (_script, pendingFile) => checks.push(JSON.parse(fs.readFileSync(pendingFile, "utf8"))),
      port: opts.port,
      autoTime: opts.autoTime,
      now: opts.now,
      ...(opts.waitMs ? { waitMs: opts.waitMs } : {})
    });
  return { updater: make(), make, work, origin, npmCalls, restarts, state, checks, stateDir: path.join(work, ".hub") };
}

async function until(fn: () => boolean, ms = 8_000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("one-tap hub update (ADR 0028)", () => {
  it("lists what merged on main since this build, newest first, and flags native app changes", async () => {
    const { updater, work } = setup();
    const running = git(work, "rev-parse", "--short=7", "HEAD");
    await updater.start();
    await until(() => updater.state().behind === 2);
    updater.stop();
    const s = updater.state();
    expect(s).toMatchObject({ enabled: true, boot: BOOT_ID, running, behind: 2, supervisor: "mac-app", canApply: true, status: "idle", blockers: [] });
    expect(s.changes.map((c) => [c.subject, c.pr])).toEqual([
      ["feat(ios): bigger tap targets", 41],
      ["Unclip 320 px headers", 40]
    ]);
    expect(s.native).toEqual({ mac: false, ios: true });
  });

  it("pulls, builds and exits for its supervisor to restart it, without reinstalling an unchanged lockfile", async () => {
    const { updater, work, origin, npmCalls, restarts } = setup();
    await updater.start();
    updater.stop();
    await updater.refresh(true);
    const started = await updater.apply();
    expect(started.status).toBe("updating");
    await until(() => restarts.length === 1);
    expect(restarts).toEqual([RESTART_EXIT_CODE]);
    expect(updater.state().status).toBe("restarting");
    expect(npmCalls).toEqual([["run", "build"]]);
    expect(git(work, "rev-parse", "HEAD")).toBe(execFileSync("git", ["rev-parse", "main"], { cwd: origin, encoding: "utf8" }).trim());
    expect(fs.readFileSync(path.join(work, ".hub", "update.log"), "utf8")).toMatch(/Update started/);
  });

  it("lets work started during the build finish before it restarts", async () => {
    const box: { state?: { busy: string[] } } = {};
    const { updater, restarts, state } = setup({
      npm: () => {
        box.state!.busy = ["1 chat turn is still running."];
        return 0;
      },
      waitMs: 20
    });
    box.state = state;
    await updater.start();
    updater.stop();
    await updater.refresh(true);
    await updater.apply();
    await until(() => /Restarting when this finishes: 1 chat turn is still running$/.test(updater.state().step ?? ""));
    expect(restarts).toEqual([]);
    state.busy = [];
    await until(() => restarts.length === 1);
  });

  it("runs npm ci when the lockfile changed", async () => {
    const { updater, npmCalls, restarts } = setup({ lockChange: true });
    await updater.start();
    updater.stop();
    await updater.refresh(true);
    await updater.apply();
    await until(() => restarts.length === 1);
    expect(npmCalls).toEqual([["ci", "--include=dev", "--no-audit", "--no-fund"], ["run", "build"]]);
  });

  it("a failed build puts the checkout back and keeps the hub running", async () => {
    let builds = 0;
    const { updater, work, restarts, npmCalls } = setup({ npm: (args) => (args[1] === "build" && ++builds === 1 ? 1 : 0) });
    const before = git(work, "rev-parse", "HEAD");
    await updater.start();
    updater.stop();
    await updater.refresh(true);
    await updater.apply();
    await until(() => updater.state().status === "failed");
    expect(updater.state().error).toMatch(/npm run build failed.*Nothing changed/);
    expect(git(work, "rev-parse", "HEAD")).toBe(before);
    // The brief reads this the next morning.
    expect(updater.state().last).toMatchObject({ kind: "update", status: "failed", from: before, reason: expect.stringMatching(/npm run build failed/) });
    // The rollback rebuilds the running commit, so dist matches what is running again.
    expect(npmCalls).toEqual([["run", "build"], ["run", "build"]]);
    expect(restarts).toEqual([]);
    expect(updater.state().canApply).toBe(true);
  });

  /** Starts an update whose first build fails, after `meanwhile` did something to the folder. */
  async function failingUpdate(opts: { beforeStart?: (work: string) => void; beforeApply?: (work: string) => void; duringBuild?: (work: string) => void }) {
    let builds = 0;
    let folder = "";
    const t = setup({
      npm: (args) => {
        if (args[1] !== "build" || ++builds > 1) return 0;
        opts.duringBuild?.(folder);
        return 1;
      }
    });
    folder = t.work;
    const started = git(t.work, "rev-parse", "HEAD");
    opts.beforeStart?.(t.work);
    await t.updater.start();
    t.updater.stop();
    // The first look at origin is over before anything else touches the folder.
    await t.updater.refresh(true);
    opts.beforeApply?.(t.work);
    await t.updater.apply();
    await until(() => t.updater.state().status === "failed");
    return { ...t, started };
  }

  it("goes back to the commit that is running when someone else had already pulled the folder", async () => {
    const t = await failingUpdate({ beforeApply: (work) => git(work, "pull", "-q", "--ff-only", "origin", "main") });
    expect(git(t.work, "rev-parse", "HEAD")).toBe(t.started);
    expect(t.npmCalls).toEqual([["run", "build"], ["run", "build"]]);
    expect(t.updater.state().error).toMatch(/Nothing changed/);
  });

  it("leaves a folder someone switched to another branch during the build alone", async () => {
    let theirs = "";
    const t = await failingUpdate({
      duringBuild: (work) => {
        git(work, "switch", "-q", "-c", "chore/theirs");
        commit(work, "theirs.txt", "work in progress\n", "chore: someone else's work");
        theirs = git(work, "rev-parse", "HEAD");
      }
    });
    expect(git(t.work, "rev-parse", "--abbrev-ref", "HEAD")).toBe("chore/theirs");
    expect(git(t.work, "rev-parse", "HEAD")).toBe(theirs);
    expect(t.npmCalls).toEqual([["run", "build"]]);
    expect(t.updater.state().error).toMatch(/folder changed during the update.*npm run build/);
  });

  it("never moves main onto a branch commit the hub happened to start from", async () => {
    let main = "";
    const t = await failingUpdate({
      beforeStart: (work) => {
        main = git(work, "rev-parse", "HEAD");
        git(work, "switch", "-q", "-c", "chore/theirs");
        commit(work, "theirs.txt", "work in progress\n", "chore: someone else's work");
      },
      beforeApply: (work) => git(work, "switch", "-q", "main")
    });
    expect(git(t.work, "rev-parse", "HEAD")).toBe(main);
    expect(t.updater.state().last).toMatchObject({ status: "failed", from: main });
  });

  it("refuses while work would be cut off, off main, with local edits, or with nothing to restart it", async () => {
    const { updater, state, work } = setup();
    await updater.start();
    updater.stop();
    await updater.refresh(true);
    state.busy = ["2 auto-runs are working. Update after they finish, or stop them first."];
    expect(updater.state()).toMatchObject({ canApply: false, blockers: state.busy });
    await expect(updater.apply()).rejects.toMatchObject({ status: 409, message: state.busy[0] });
    state.busy = [];
    fs.appendFileSync(path.join(work, "package-lock.json"), "\n");
    await updater.refresh(false);
    expect(updater.state().blockers).toEqual(["The checkout has uncommitted changes."]);
    git(work, "checkout", "-q", "--", "package-lock.json");
    git(work, "checkout", "-q", "-b", "feat/x");
    await updater.refresh(false);
    expect(updater.state().blockers).toEqual(["The checkout is on feat/x, not main."]);

    const manual = setup({ env: {} });
    await manual.updater.start();
    manual.updater.stop();
    expect(manual.updater.state().blockers[0]).toMatch(/started by hand/);
    expect(manual.updater.state().canApply).toBe(false);
  });

  it("knows its supervisor and reads PR numbers from squash subjects", () => {
    expect(detectSupervisor({ LUKA_HUB_SUPERVISOR: "launchd" })).toBe("launchd");
    expect(detectSupervisor({ XPC_SERVICE_NAME: "com.luka.ai-hub" })).toBe("launchd");
    expect(detectSupervisor({ XPC_SERVICE_NAME: "application.com.apple.Terminal.1" })).toBeNull();
    expect(detectSupervisor({ LUKA_HUB_SUPERVISOR: "pm2" })).toBeNull();
    expect(parseSubject("Unclip 320 px headers (#40)")).toEqual({ subject: "Unclip 320 px headers", pr: 40 });
    expect(parseSubject("chore: no PR")).toEqual({ subject: "chore: no PR" });
  });

  it("answers enabled: false when updates are off, and 409 with the reason when blocked", async () => {
    const off = new Hono();
    registerUpdateRoutes(off, undefined);
    expect(await (await off.request("/api/hub/update")).json()).toEqual({ enabled: false });
    expect((await off.request("/api/hub/update", { method: "POST" })).status).toBe(404);

    const { updater, state } = setup();
    await updater.start();
    updater.stop();
    state.busy = ["1 chat turn is still running."];
    const app = new Hono();
    registerUpdateRoutes(app, updater);
    const res = await app.request("/api/hub/update", { method: "POST" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("1 chat turn is still running.");
    const check = await app.request("/api/hub/update/check", { method: "POST" });
    expect(((await check.json()) as { behind: number }).behind).toBe(2);
  });

  it("re-runs npm ci on rollback when package-lock.json changed", async () => {
    let builds = 0;
    const { updater, npmCalls, work } = setup({
      lockChange: true,
      npm: (args) => (args[1] === "build" && ++builds === 1 ? 1 : 0)
    });
    const before = git(work, "rev-parse", "HEAD");
    await updater.start();
    updater.stop();
    await updater.refresh(true);
    await updater.apply();
    await until(() => updater.state().status === "failed");
    expect(git(work, "rev-parse", "HEAD")).toBe(before);
    expect(npmCalls).toEqual([
      ["ci", "--include=dev", "--no-audit", "--no-fund"],
      ["run", "build"],
      ["ci", "--include=dev", "--no-audit", "--no-fund"],
      ["run", "build"]
    ]);
  });
});

const launchd = { LUKA_HUB_SUPERVISOR: "launchd", XPC_SERVICE_NAME: "com.luka.ai-hub" };
const at = (hour: number, minute: number) => new Date(2026, 11, 12, hour, minute);

describe("quiet-hour update and rollback (ADR 0046)", () => {
  it("updates by itself only in the window, once nothing runs, and tells the self-check where to go back to", async () => {
    const clock = { now: at(1, 29) };
    const t = setup({ env: launchd, port: 3999, autoTime: { hour: 1, minute: 30 }, now: () => clock.now });
    const before = git(t.work, "rev-parse", "HEAD");
    await t.updater.start();
    t.updater.stop();
    await t.updater.autoTick();
    expect(t.updater.state().status).toBe("idle");
    clock.now = at(2, 16);
    await t.updater.autoTick();
    expect(t.updater.state().status).toBe("idle");

    clock.now = at(1, 31);
    t.state.busy = ["1 chat turn is still running."];
    await t.updater.autoTick();
    expect(t.updater.state().status).toBe("idle");
    t.state.busy = [];
    await t.updater.autoTick();
    await until(() => t.restarts.length === 1);
    expect(t.checks).toEqual([
      expect.objectContaining({
        kind: "update",
        auto: true,
        from: before,
        to: git(t.work, "rev-parse", "HEAD"),
        port: 3999,
        oldBoot: BOOT_ID,
        supervisor: "launchd",
        label: "com.luka.ai-hub",
        lockChanged: false,
        repoDir: t.work
      })
    ]);
    expect(fs.existsSync(updatePaths(t.stateDir).watchdog)).toBe(true);
    // Nothing else may move the checkout while the restarted build is being checked.
    expect(t.updater.state().blockers).toContain("The last update is still being checked. Try again in a minute.");
  });

  it("leaves updates to the tap when launchd can't restart it, and never retakes a commit it went back from", async () => {
    const mac = setup({ port: 3999, autoTime: { hour: 1, minute: 30 }, now: () => at(1, 31) });
    await mac.updater.start();
    mac.updater.stop();
    await mac.updater.autoTick();
    expect(mac.updater.state().status).toBe("idle");

    const t = setup({ env: launchd, port: 3999, autoTime: { hour: 1, minute: 30 }, now: () => at(1, 31) });
    await t.updater.start();
    t.updater.stop();
    const main = git(t.origin, "rev-parse", "main");
    writeJson(updatePaths(t.stateDir).skip, { sha: main });
    await t.updater.autoTick();
    expect(t.updater.state()).toMatchObject({ status: "idle", behind: 2, canApply: true });
  });

  it("one tap goes back to the commit before the last update", async () => {
    const t = setup({ env: launchd, port: 3999, autoTime: { hour: 1, minute: 30 }, now: () => at(1, 31) });
    const before = git(t.work, "rev-parse", "HEAD");
    await t.updater.start();
    t.updater.stop();
    await t.updater.apply();
    await until(() => t.restarts.length === 1);
    const after = git(t.work, "rev-parse", "HEAD");
    // The self-check passed: it writes the receipt and drops the pending marker.
    fs.rmSync(updatePaths(t.stateDir).pending);
    writeJson(updatePaths(t.stateDir).receipt, { kind: "update", status: "ok", auto: true, from: before, to: after, at: at(1, 32).toISOString(), changes: [], native: { mac: false, ios: false } });

    const restarted = t.make();
    await restarted.start();
    restarted.stop();
    const app = new Hono();
    registerUpdateRoutes(app, restarted);
    const post = (to: string) => app.request("/api/hub/update/rollback", { method: "POST", body: JSON.stringify({ to }) });
    expect((await post("0000000")).status).toBe(409);
    expect((await post(after.slice(0, 7))).status).toBe(202);
    await until(() => t.restarts.length === 2);
    expect(git(t.work, "rev-parse", "HEAD")).toBe(before);
    expect(t.checks[1]).toMatchObject({ kind: "rollback", auto: false, from: after, to: before });
    expect(readSkipped(t.stateDir)).toBe(after);
    expect(readReceipt(t.stateDir)?.kind).toBe("update");
  });
});

describe("the self-check after a restart (ops/update-watchdog.mjs)", () => {
  const script = path.resolve(import.meta.dirname, "../../../ops/update-watchdog.mjs");

  /** A checkout on the new commit, a fake npm, and a fake hub answering `/api/health`. */
  async function check(health: (n: number, to: string) => { status?: number; body: Record<string, unknown> }) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "hub-watchdog-"));
    dirs.push(root);
    const repo = path.join(root, "repo");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    commit(repo, "a.txt", "1\n", "old");
    const from = git(repo, "rev-parse", "HEAD");
    commit(repo, "a.txt", "2\n", "new");
    const to = git(repo, "rev-parse", "HEAD");
    const bin = path.join(root, "bin");
    fs.mkdirSync(bin);
    const npmLog = path.join(root, "npm.log");
    fs.writeFileSync(path.join(bin, "npm"), `#!/bin/sh\necho "$@" >> "${npmLog}"\n`, { mode: 0o755 });
    let n = 0;
    const server = http.createServer((_req, res) => {
      const answer = health(n++, to);
      res.writeHead(answer.status ?? 200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer.body));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const paths = updatePaths(path.join(root, "state"));
    writeJson(paths.pending, {
      kind: "update",
      auto: true,
      from,
      to,
      changes: [{ sha: to.slice(0, 7), subject: "new" }],
      native: { mac: false, ios: false },
      lockChanged: false,
      repoDir: repo,
      port: (server.address() as { port: number }).port,
      oldBoot: "old-boot",
      supervisor: "mac-app",
      startedAt: new Date().toISOString(),
      timing: { everyMs: 20, upMs: 1_200, steady: 3 }
    });
    const env = { PATH: `${bin}:${process.env.PATH}`, HOME: root };
    try {
      await new Promise<void>((resolve, reject) => execFile(process.execPath, [script, paths.pending], { env }, (err) => (err ? reject(err) : resolve())));
    } finally {
      server.close();
    }
    return {
      from,
      to,
      head: git(repo, "rev-parse", "HEAD"),
      receipt: readReceipt(path.join(root, "state")),
      skipped: readSkipped(path.join(root, "state")),
      npm: fs.existsSync(npmLog) ? fs.readFileSync(npmLog, "utf8").trim().split("\n") : [],
      pending: fs.existsSync(paths.pending)
    };
  }

  it("passes a new boot of the new commit that stays up", async () => {
    const r = await check((_n, to) => ({ body: { ok: true, db: true, boot: "new-boot", commit: to.slice(0, 7) } }));
    expect(r.receipt).toMatchObject({ status: "ok", from: r.from, to: r.to, auto: true });
    expect(r).toMatchObject({ head: r.to, skipped: null, npm: [], pending: false });
  });

  it("goes back and rebuilds when the database does not open", async () => {
    const r = await check(() => ({ status: 503, body: { ok: false, db: false } }));
    expect(r.receipt).toMatchObject({ status: "rolled-back", reason: expect.stringMatching(/its database does not open.*Reopen Luka Hub/) });
    expect(r).toMatchObject({ head: r.from, skipped: r.to, npm: ["run build"], pending: false });
  });

  it("takes a build that keeps restarting for a failed one", async () => {
    const r = await check((n) => ({ body: { ok: true, db: true, boot: `boot-${n}` } }));
    expect(r.receipt).toMatchObject({ status: "rolled-back", reason: expect.stringMatching(/it keeps restarting/) });
    expect(r.head).toBe(r.from);
  });
});
