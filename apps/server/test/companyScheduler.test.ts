import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import { retireSweepLaunchdJobs } from "../src/company/launchd.js";
import { sweepPaths, type IosSweepOptions, type IosSweepResult } from "../src/company/iosSweep.js";
import { CompanySweeps, parseClock, sweepNight, SWEEP_RETRY_MS, type CompanySweepsOptions } from "../src/company/scheduler.js";
import { companyTargets, projectCommandEnv } from "../src/company/targets.js";
import type { PushMessage } from "../src/watch/push.js";

/** ADR 0046: the hub runs the nightly sweeps itself, retries once, then alerts and files a finding. */

const dbs: HubDatabase[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "sweeps-"));
  dirs.push(d);
  return d;
}

/** Local wall-clock time: the schedule is about Luka's night, whatever the time zone. */
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

const done: IosSweepResult = { status: "done", at: "", sha: "abc" };
const broke = (reason: string): IosSweepResult => ({ status: "failed", at: "", reason });

function setup(results: (IosSweepResult | Error)[], over: Partial<CompanySweepsOptions> = {}) {
  const stateDir = tmp();
  const db = new HubDatabase(":memory:");
  dbs.push(db);
  const clock = { now: at(11, 2, 30) };
  const pushes: PushMessage[] = [];
  const runs: Date[] = [];
  const build = () =>
    new CompanySweeps({
      targets: companyTargets({}, "/Users/x"),
      stateDir,
      store: db.companyFindings,
      hubFindings: db.findings,
      push: { name: "fake", send: async (m) => void pushes.push(m) },
      publicUrl: "https://mini.example.ts.net",
      pushOpen: "app",
      now: () => clock.now,
      sweep: async () => {
        runs.push(clock.now);
        const next = results.shift() ?? done;
        if (next instanceof Error) throw next;
        return next;
      },
      ...over
    });
  const tickAt = async (sweeps: CompanySweeps, when: Date) => {
    clock.now = when;
    await sweeps.tick();
  };
  return { stateDir, db, clock, pushes, runs, build, tickAt };
}

describe("the sweep window", () => {
  it("opens at the sweep time, stays open for a missed night, and handles a time before midnight", () => {
    const t = { hour: 2, minute: 30 };
    expect(sweepNight(at(11, 2, 29), t)).toBeNull();
    expect(sweepNight(at(11, 2, 30), t)).toBe("2026-12-11");
    expect(sweepNight(at(11, 6, 59), t)).toBe("2026-12-11");
    expect(sweepNight(at(11, 7, 0), t)).toBeNull();
    expect(sweepNight(at(12, 1, 0), { hour: 23, minute: 0 })).toBe("2026-12-11");
    expect(parseClock("1:05", t)).toEqual({ hour: 1, minute: 5 });
    expect(parseClock("25:00", t)).toEqual(t);
  });
});

describe("nightly sweeps in the hub", () => {
  it("sweeps once a night, not before the sweep time and not twice after a restart", async () => {
    const { runs, build, tickAt } = setup([]);
    const sweeps = build();
    await tickAt(sweeps, at(11, 1, 0));
    expect(runs).toHaveLength(0);
    await tickAt(sweeps, at(11, 2, 30));
    await tickAt(sweeps, at(11, 2, 31));
    await tickAt(build(), at(11, 3, 0));
    expect(runs).toHaveLength(1);
    expect(sweeps.night("maliritam")).toMatchObject({ night: "2026-12-11", status: "done", attempts: 1 });
    await tickAt(sweeps, at(12, 2, 30));
    expect(runs).toHaveLength(2);
  });

  it("retries a machine failure once after a wait, and says nothing when the retry works", async () => {
    const { runs, pushes, db, build, tickAt } = setup([broke("No available iPhone simulator.")]);
    const sweeps = build();
    await tickAt(sweeps, at(11, 2, 30));
    expect(sweeps.night("maliritam")).toMatchObject({ status: "retry", attempts: 1, reason: "No available iPhone simulator." });
    await tickAt(sweeps, at(11, 2, 35));
    expect(runs).toHaveLength(1);
    await tickAt(sweeps, new Date(at(11, 2, 30).getTime() + SWEEP_RETRY_MS));
    expect(runs).toHaveLength(2);
    expect(sweeps.night("maliritam")).toMatchObject({ status: "done", attempts: 2 });
    expect(pushes).toHaveLength(0);
    expect(db.findings.list()).toHaveLength(0);
  });

  it("pushes an alert and files one hub finding when it fails again", async () => {
    const { stateDir, runs, pushes, db, build, tickAt } = setup([broke("xcodebuild test timed out."), new Error("spawn EBADF")]);
    const log = sweepPaths(stateDir, "maliritam");
    fs.mkdirSync(log.work, { recursive: true });
    fs.writeFileSync(log.log, "Testing started\nxcodebuild: error: lost the simulator\n");
    const sweeps = build();
    await tickAt(sweeps, at(11, 2, 30));
    await tickAt(sweeps, at(11, 2, 45));
    await tickAt(sweeps, at(11, 3, 30));
    await tickAt(build(), at(11, 4, 0));
    expect(runs).toHaveLength(2);
    expect(sweeps.night("maliritam")).toMatchObject({ status: "broken", reason: "The sweep crashed: spawn EBADF" });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ title: "Mali Ritam sweep broke", body: "The sweep crashed: spawn EBADF", clickUrl: "lukahub://home", priority: 4 });
    const [finding] = db.findings.list();
    expect(finding).toMatchObject({ journey: "company-sweep/maliritam", invariant: "sweep-broken", status: "queued", proofKind: "vitest" });
    expect(db.findings.observations(finding.id)[0].evidence).toContain("lost the simulator");
    expect(db.companyFindings.list("maliritam")).toHaveLength(0);
  });

  it("counts a sweep the hub died under, but not one a clean shutdown stopped", async () => {
    const { stateDir, runs, build, tickAt } = setup([]);
    const schedule = path.join(stateDir, "company", "schedule.json");
    fs.mkdirSync(path.dirname(schedule), { recursive: true });
    fs.writeFileSync(schedule, JSON.stringify({ maliritam: { night: "2026-12-11", status: "running", attempts: 1 } }));
    const sweeps = build();
    await tickAt(sweeps, at(11, 2, 50));
    expect(runs).toHaveLength(0);
    expect(sweeps.night("maliritam")).toMatchObject({ status: "retry", reason: expect.stringContaining("cut off") });

    let aborted: IosSweepOptions["signal"];
    const hung = setup([], {
      sweep: (_target, o) =>
        new Promise<IosSweepResult>((resolve) => {
          aborted = o.signal;
          o.signal?.addEventListener("abort", () => resolve(broke("Stopped: the hub shut down while the sweep ran.")));
        })
    });
    const running = hung.build();
    const tick = hung.tickAt(running, at(11, 2, 30));
    expect(running.busy()).toEqual(["The Mali Ritam sweep is running."]);
    await running.stop();
    await tick;
    expect(aborted?.aborted).toBe(true);
    expect(running.busy()).toEqual([]);
    expect(running.night("maliritam")).toMatchObject({ status: "pending", attempts: 0 });
  });

  it("waits for a sweep run by hand and for an update, without spending an attempt", async () => {
    let updating: string | null = "The hub is updating.";
    const { stateDir, runs, build, tickAt } = setup([], { holdOff: () => updating });
    const sweeps = build();
    await tickAt(sweeps, at(11, 2, 30));
    expect(runs).toHaveLength(0);
    updating = null;
    const lock = sweepPaths(stateDir, "maliritam").lockFile;
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(lock, String(process.ppid));
    expect(sweeps.busy()).toEqual(["The Mali Ritam sweep is running."]);
    await tickAt(sweeps, at(11, 2, 31));
    expect(runs).toHaveLength(0);
    // A lock far older than any sweep was left by a process that died.
    const old = new Date(Date.now() - 4 * 60 * 60_000);
    fs.utimesSync(lock, old, old);
    await tickAt(sweeps, at(11, 2, 32));
    expect(runs).toHaveLength(1);
  });
});

describe("taking over from the slice 1 launchd job", () => {
  it("removes only the job the old setup script wrote", async () => {
    const home = tmp();
    const agents = path.join(home, "Library", "LaunchAgents");
    fs.mkdirSync(agents, { recursive: true });
    const plist = path.join(agents, "com.luka.company-sweep.maliritam.plist");
    const calls: string[][] = [];
    const shell = async (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      return { code: 0, stdout: "", stderr: "" };
    };
    const targets = companyTargets({}, "/Users/x");
    const run = () => retireSweepLaunchdJobs(targets, { home, uid: 501, shell, platform: "darwin" });

    fs.writeFileSync(plist, "<plist><!-- written by hand --></plist>");
    expect(await run()).toEqual([]);
    fs.writeFileSync(plist, "<!-- Generated by ops/setup-launchd.mjs --company (ADR 0045). -->");
    expect(await retireSweepLaunchdJobs(targets, { home, uid: 501, shell, platform: "linux" })).toEqual([]);
    expect(await run()).toEqual(["com.luka.company-sweep.maliritam"]);
    expect(calls).toEqual([["launchctl", "bootout", "gui/501/com.luka.company-sweep.maliritam"]]);
    expect(fs.existsSync(plist)).toBe(false);
    expect(await run()).toEqual([]);
  });
});

describe("a project command's environment", () => {
  it("carries no hub tokens, keys or webhooks into the project's build and tests", () => {
    const env = projectCommandEnv(
      { PATH: "/bin", HOME: "/Users/x", HUB_PUSH_NTFY_TOKEN: "t", HUB_TOKEN: "t", XAI_API_KEY: "k", GROK_BOT_WEBHOOK_URL: "u", HUB_MALIRITAM_DIR: "/m" },
      () => false
    );
    expect(Object.keys(env).sort()).toEqual(["HOME", "HUB_MALIRITAM_DIR", "PATH", "USER"]);
    expect(env.USER).toBe(os.userInfo().username);
    expect(projectCommandEnv({ USER: "luka" }, () => false).USER).toBe("luka");
  });
});
