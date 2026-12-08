import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { realShell, type Shell } from "../src/autoRun/runner.js";
import { BOOT_ID, HubUpdater, RESTART_EXIT_CODE, detectSupervisor, parseSubject, registerUpdateRoutes } from "../src/selfUpdate.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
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
function setup(opts: { env?: NodeJS.ProcessEnv; npm?: (args: string[]) => number; lockChange?: boolean; waitMs?: number } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hub-update-"));
  dirs.push(root);
  const origin = path.join(root, "origin.git");
  const work = path.join(root, "work");
  const other = path.join(root, "other");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, work], { stdio: "ignore" });
  commit(work, "package-lock.json", "{}\n", "chore: start");
  commit(work, ".gitignore", "node_modules/\n.hub/\n", "chore: ignore");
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
  const updater = new HubUpdater({
    repoDir: work,
    shell,
    env: opts.env ?? { LUKA_HUB_SUPERVISOR: "mac-app" },
    busy: () => state.busy,
    restart: (code) => restarts.push(code),
    ...(opts.waitMs ? { waitMs: opts.waitMs } : {})
  });
  return { updater, work, origin, npmCalls, restarts, state };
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
    expect(npmCalls).toEqual([["ci", "--no-audit", "--no-fund"], ["run", "build"]]);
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
    // The rollback rebuilds the running commit, so dist matches what is running again.
    expect(npmCalls).toEqual([["run", "build"], ["run", "build"]]);
    expect(restarts).toEqual([]);
    expect(updater.state().canApply).toBe(true);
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
      ["ci", "--no-audit", "--no-fund"],
      ["run", "build"],
      ["ci", "--no-audit", "--no-fund"],
      ["run", "build"]
    ]);
  });
});
