import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentTurn } from "../src/autoRun/agentTurn.js";
import { frictionFinding, type FindingInput, type FindingStore } from "../src/autoRun/findings.js";
import { CLAUDE_SLOT, CODEX_SLOT, SEAT_ORDER, seatOrder } from "../src/autoRun/lanes.js";
import { registerAutoRunRoutes, registerFindingRoutes } from "../src/modules/autoRun/index.js";
import type { AccountsService } from "../src/accounts.js";
import { AutoRunner, START_STEPS, type ClaudeLane, type QaSweep, type Shell, type ShellOptions, type StartStepReport } from "../src/autoRun/runner.js";
import { AutoRunService, nextSeat, sweepDue, type AutoRunState } from "../src/autoRun/service.js";
import { HubDatabase } from "../src/db.js";
import { RunManager } from "../src/runs.js";
import { claudeLane, fakeReviewer, fakeShell, fakeTurn, seedFindings, until, untilKilled, writes } from "./helpers/autoRunFakes.js";

/**
 * "Start tells the truth" (agents plan, slice a; ADR 0057): every Start click ends in a run or
 * in a coded reason, its checks are a checklist in the state, and it never waits for the QA sweep.
 */

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

const numstat = "12\t3\tapps/web/src/App.tsx\n";

/** `agy usage --json` with this much left in the weekly and the 5-hour window. */
const usage = (week: number, fiveHour: number) =>
  JSON.stringify({
    command: {
      data: {
        groups: [
          {
            name: "Gemini Models",
            description: "Models within this group: Gemini 4 Hydrogen, Gemini 4 Neon",
            buckets: [
              { window: "weekly", remaining_fraction: week, reset_time: "2026-12-13T10:00:00Z" },
              { window: "5h", remaining_fraction: fiveHour, reset_time: "2026-12-09T14:00:00Z" }
            ]
          }
        ]
      }
    }
  });

function repo(signedIn: number[] = [1, 3]) {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-start-"));
  cleanups.push(() => fs.rmSync(repoDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  for (const n of signedIn) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: Object.fromEntries(signedIn.map((n) => [String(n), `a${n}@example.com`])) }));
  return { repoDir, stateDir };
}

/** A shell where each Google account answers `agy usage --json` with its own reading. */
function shellWith(o: { quota?: Record<number, string>; on?: (cmd: string, args: string[], opts: ShellOptions) => { code: number; stdout?: string; stderr?: string } | undefined; hold?: (cmd: string, args: string[]) => Promise<void> | void } = {}) {
  return fakeShell({
    numstat,
    ...(o.hold ? { hold: o.hold } : {}),
    on: (cmd, args, opts) => {
      const custom = o.on?.(cmd, args, opts);
      if (custom) return custom;
      if (cmd !== "agy" || args[0] !== "usage") return undefined;
      const slot = Number(/agy-accounts\/(\d)$/.exec(opts.env?.HOME ?? "")?.[1]);
      const reading = o.quota?.[slot];
      return reading ? { code: 0, stdout: reading } : { code: 1, stdout: "" };
    }
  });
}

function runnerFixture(shell: Shell, agentTurn: AgentTurn, extra: { findings?: FindingStore; signedIn?: number[]; claude?: ClaudeLane; dryRun?: boolean; qaSweep?: boolean; now?: () => Date } = {}) {
  const { repoDir, stateDir } = repo(extra.signedIn);
  return new AutoRunner({
    repoDir,
    stateDir,
    agyBin: "agy",
    gitIdentity: { name: "Luka", email: "luka@example.com" },
    shell,
    agentTurn,
    ciPollMs: 5,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    owner: "hub",
    findings: extra.findings ?? seedFindings(),
    qaSweep: extra.qaSweep ?? false,
    reviewer: fakeReviewer().reviewer,
    ...(extra.claude ? { claude: extra.claude } : {}),
    ...(extra.now ? { now: extra.now } : {}),
    ...(extra.dryRun === false ? {} : { dryRun: true })
  });
}

function serviceFixture(
  shell: Shell,
  agentTurn: AgentTurn,
  extra: { findings?: number; qaSweep?: boolean; forceDryRun?: boolean; claudeLane?: Omit<ClaudeLane, "quota">; accounts?: AccountsService; resolveGitIdentity?: () => Promise<{ name: string; email: string }>; now?: () => Date } = {}
) {
  const { repoDir, stateDir } = repo();
  const db = new HubDatabase(path.join(repoDir, "hub.db"));
  seedFindings(extra.findings ?? 3, db.findings);
  const service = new AutoRunService({
    repoDir,
    stateDir,
    agyBin: "agy",
    db,
    runs: new RunManager(),
    shell,
    agentTurn,
    ciPollMs: 5,
    changeThrottleMs: 0,
    qaSweep: extra.qaSweep ?? false,
    ...(extra.forceDryRun ? { forceDryRun: true } : {}),
    ...(extra.claudeLane ? { claudeLane: extra.claudeLane } : {}),
    ...(extra.accounts ? { accounts: extra.accounts } : {}),
    ...(extra.now ? { now: extra.now } : {}),
    ensureWorkspace: () => db.upsertWorkspace({ id: "hub", name: "Luka Hub", path: repoDir, kind: "repo" }),
    resolveGitIdentity: extra.resolveGitIdentity ?? (async () => ({ name: "Luka", email: "luka@example.com" }))
  });
  const app = new Hono();
  registerAutoRunRoutes(app, service, { heartbeatMs: 1000 });
  registerFindingRoutes(app, db, service);
  cleanups.unshift(() => db.close());
  const call = async (method: string, url: string, body?: object) => {
    const res = await app.request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { state?: AutoRunState } };
  };
  return { service, db, call };
}

describe("start reasons (agents plan, slice a)", () => {
  it("gives every refusal its own code from its own guard, and keeps the sentences for the command line", async () => {
    const m = shellWith({ quota: { 1: usage(0, 0.9) } });
    const runner = runnerFixture(m.shell, fakeTurn(untilKilled).turn, { signedIn: [1], findings: seedFindings(0), now: () => new Date("2026-12-09T10:00:00Z") });
    // Not signed in, and a window under its minimum.
    const first = await runner.startBatch([1, 3], 3);
    expect(first.runs).toEqual([]);
    // In the seats' order, although sign-in is checked before quota.
    expect(first.reasons).toEqual([
      {
        slot: 1,
        code: "low_quota",
        text: "A1: the Gemini Models weekly window has 0% left, it resets 2026-12-13T10:00:00.000Z, so it did not start.",
        until: "2026-12-13T10:00:00.000Z",
        quota: { leftPercent: 0, neededPercent: 0, window: "week" }
      },
      { slot: 3, code: "not_signed_in", text: "A3 is not signed in." }
    ]);
    expect(first.skipped).toEqual(first.reasons.map((r) => r.text));
  });

  it("tells a pause Luka set from one a quota wall set, and names the seat that is working", async () => {
    const m = shellWith();
    const claude = claudeLane(fakeTurn(untilKilled).turn);
    const runner = runnerFixture(m.shell, fakeTurn(untilKilled).turn, { claude, findings: seedFindings(3) });
    const lukaUntil = runner.ledger.pause(1, 2, "luka").toISOString();
    const quotaUntil = runner.ledger.pause(3, 24, "quota").toISOString();
    const working = await runner.startBatch([CLAUDE_SLOT], 3);
    expect(working.runs).toHaveLength(1);
    const batch = await runner.startBatch([1, 3, CLAUDE_SLOT], 3);
    expect(batch.runs).toEqual([]);
    expect(batch.reasons).toEqual([
      { slot: 1, code: "paused_by_luka", text: `A1 is paused until ${lukaUntil}.`, until: lukaUntil },
      { slot: 3, code: "paused_for_quota", text: `A3 is paused until ${quotaUntil}.`, until: quotaUntil },
      { slot: CLAUDE_SLOT, code: "working", text: "Claude is already working." }
    ]);
    runner.stopAll();
    await working.done;
  });

  it("names the Claude seat's blocking window and its higher bar", async () => {
    const now = new Date("2026-12-12T12:00:00.000Z");
    const reading = {
      at: now.toISOString(),
      group: "Claude",
      windows: [
        { window: "5h" as const, usedFraction: 1, resetsAt: "2026-12-12T19:18:00.000Z" },
        { window: "week" as const, usedFraction: 0.3, resetsAt: "2026-12-15T10:00:00.000Z" }
      ],
      headroom: 0,
      limiting: "5h" as const
    };
    const claude = claudeLane(fakeTurn(writes()).turn, { quota: () => reading });
    const runner = runnerFixture(shellWith().shell, fakeTurn(writes()).turn, { claude, now: () => now });
    const batch = await runner.startBatch([CLAUDE_SLOT], 3);
    expect(batch.reasons).toEqual([
      expect.objectContaining({ slot: CLAUDE_SLOT, code: "low_quota", until: "2026-12-12T19:18:00.000Z", quota: { leftPercent: 0, neededPercent: 0, window: "5h" } })
    ]);
  });

  it("says the cap is used up, and that the queue is empty, per seat", async () => {
    const m = shellWith();
    const real = runnerFixture(m.shell, fakeTurn(writes()).turn, { dryRun: false });
    const capped = await real.startBatch([1, 3], 0);
    expect(capped.reasons).toEqual([
      { slot: 1, code: "cap", text: "A1: today's cap of 0 is used up." },
      { slot: 3, code: "cap", text: "A3: today's cap of 0 is used up." }
    ]);
    const empty = await runnerFixture(m.shell, fakeTurn(writes()).turn, { findings: seedFindings(0) }).startBatch([1, 3], 3);
    expect(empty.reasons).toEqual([
      { slot: 1, code: "empty_queue", text: "A1: no finding is queued, so it did not start." },
      { slot: 3, code: "empty_queue", text: "A3: no finding is queued, so it did not start." }
    ]);
  });

  it("reports each check in order as it ends, and stops at the one that failed", async () => {
    const steps: StartStepReport[] = [];
    const runner = runnerFixture(shellWith().shell, fakeTurn(writes()).turn);
    const batch = await runner.startBatch([1, 3], 3, { max: 1, onStep: (s) => steps.push(s) });
    expect(steps.map((s) => `${s.id}:${s.status}`)).toEqual(START_STEPS.map((id) => `${id}:ok`));
    expect(steps.at(-1)?.detail).toBe(`A1 took F${batch.runs[0].finding?.id}.`);
    expect(batch.runs.map((r) => r.slot)).toEqual([1]);
    await batch.done;

    const paused: StartStepReport[] = [];
    runner.ledger.pause(1, 2, "luka");
    runner.ledger.pause(3, 2, "luka");
    await runner.startBatch([1, 3], 3, { onStep: (s) => paused.push(s) });
    expect(paused.map((s) => `${s.id}:${s.status}`)).toEqual(["kill_switch:ok", "identity:ok", "seats:failed"]);
    expect(paused.at(-1)?.detail).toBe("No seat is free.");
  });

  it("one run goes to the first seat in the given order that passes its gates, and reads no further quota", async () => {
    const usageCalls: number[] = [];
    const m = shellWith({
      on: (cmd, args, opts) => {
        if (cmd === "agy" && args[0] === "usage") usageCalls.push(Number(/agy-accounts\/(\d)$/.exec(opts.env?.HOME ?? "")?.[1]));
        return undefined;
      },
      quota: { 1: usage(0, 0.9), 3: usage(0.9, 0.9) }
    });
    const reading = { at: new Date().toISOString(), group: "Claude", windows: [{ window: "5h" as const, usedFraction: 0.1, resetsAt: null }], headroom: 0.9, limiting: "5h" as const };
    const claude = claudeLane(fakeTurn(writes()).turn, { quota: () => reading });
    const runner = runnerFixture(m.shell, fakeTurn(writes()).turn, { claude, now: () => new Date("2026-12-09T10:00:00Z") });
    const batch = await runner.startBatch(runner.seatChain(), 3, { max: 1 });
    expect(batch.runs.map((r) => r.slot)).toEqual([CLAUDE_SLOT]);
    expect(batch.reasons).toEqual([]);
    expect(usageCalls).toEqual([]);
    await batch.done;
    // With Claude paused the same click moves on: A1 is low, so A3 takes it.
    runner.ledger.pause(CLAUDE_SLOT, 1, "luka");
    const next = await runner.startBatch(runner.seatChain(), 3, { max: 1 });
    expect(next.runs.map((r) => r.slot)).toEqual([3]);
    expect(next.reasons.map((r) => `${r.slot}:${r.code}`)).toEqual([`${CLAUDE_SLOT}:paused_by_luka`, "1:low_quota"]);
    await next.done;
  });

  it("Run on a chosen finding starts that finding, and says so when it was already taken", async () => {
    const findings = seedFindings(3);
    const runner = runnerFixture(shellWith().shell, fakeTurn(untilKilled).turn, { findings });
    const top = findings.list({ statuses: ["queued"] })[0];
    const chosen = findings.list({ statuses: ["queued"] })[2];
    const batch = await runner.startBatch([1, 3], 3, { findingId: chosen.id });
    expect(batch.runs).toHaveLength(1);
    expect(batch.runs[0]).toMatchObject({ slot: 1, finding: { id: chosen.id, fence: 1 } });
    expect(findings.get(top.id)?.status).toBe("queued");
    const taken = await runner.startBatch([1, 3], 3, { findingId: chosen.id });
    expect(taken.runs).toEqual([]);
    expect(taken.reasons).toEqual([
      { slot: 1, code: "working", text: "A1 is already working." },
      { slot: 3, code: "empty_queue", text: "That finding was already taken." }
    ]);
    runner.stopAll();
    await batch.done;
  });

  it("a start never runs the QA sweep, and two worktrees never clone their dependencies at once", async () => {
    let cloning = 0;
    let overlap = 0;
    const m = shellWith({
      hold: async (cmd, args) => {
        if (cmd !== "npm" || args[0] !== "ci") return;
        cloning += 1;
        overlap = Math.max(overlap, cloning);
        await new Promise((r) => setTimeout(r, 15));
        cloning -= 1;
      }
    });
    const runner = runnerFixture(m.shell, fakeTurn(writes()).turn, { qaSweep: true });
    const batch = await runner.startBatch([1, 3], 3);
    expect(batch.runs).toHaveLength(2);
    await batch.done;
    expect(m.calls.some((c) => c.cmd === "node" && c.args[0] === "ops/qa/shots.mjs" && c.cwd.endsWith(path.join("sweep", "tree")))).toBe(false);
    expect(runner.lastSweep()).toBeNull();
    // The sweep's checkout and a run's worktree go through the same step, one at a time.
    const dirs = ["one", "two", "three"].map((n) => {
      const d = path.join(runner.autoRunDir, "deps-test", n);
      fs.mkdirSync(d, { recursive: true });
      return d;
    });
    overlap = 0;
    const got = await Promise.all(dirs.map((d) => runner.prepareDeps(d, d)));
    expect(got.every((g) => g.ok)).toBe(true);
    expect(overlap).toBe(1);
  });
});

describe("the start state (agents plan, slice a)", () => {
  it("is written before the first wait, ticks its steps in order, and ends in the run it started", async () => {
    // GitHub takes a moment to answer, as it does for real, so the stream gets a turn mid-check.
    const slowGh = shellWith({ hold: (cmd, args) => (cmd === "gh" && args[0] === "api" ? new Promise<void>((r) => setTimeout(r, 20)) : undefined) });
    const { service, call } = serviceFixture(slowGh.shell, fakeTurn(untilKilled).turn);
    const seen: AutoRunState[] = [];
    const unsubscribe = service.subscribe((s) => seen.push(s));
    expect(service.state().start).toBeNull();
    const pending = service.startRuns({ max: 1 });
    // No await yet: the click already has its first check.
    const first = service.state().start;
    expect(first).toMatchObject({ status: "checking", reasons: [], runIds: [] });
    expect(first?.steps.map((s) => s.id)).toEqual([...START_STEPS]);
    expect(first?.steps.map((s) => s.status)).toEqual(["ok", "pending", "pending", "pending", "pending", "pending"]);
    expect(first?.steps[0].detail).toBe("Off.");
    const batch = await pending;
    const done = service.state().start;
    expect(done).toMatchObject({ status: "done", reasons: [], runIds: [batch.runs[0].id] });
    expect(done?.steps.map((s) => s.status)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
    await until(() => seen.some((s) => s.start?.status === "done"));
    // The stream carried the checklist while it was still checking, kill switch first.
    const early = seen.find((s) => s.start?.status === "checking")?.start;
    expect(early?.steps.map((s) => s.status)).toEqual(["ok", "pending", "pending", "pending", "pending", "pending"]);
    // The next click replaces it.
    const again = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    expect(again.body.reasons).toEqual([{ slot: 1, code: "working", text: "A1 is already working." }]);
    expect(again.body.skipped).toEqual(["A1 is already working."]);
    expect(again.body.state?.start).toMatchObject({ status: "done", runIds: [], reasons: [{ slot: 1, code: "working" }] });
    expect(again.body.state?.start?.steps.find((s) => s.id === "seats")).toMatchObject({ status: "failed", detail: "No seat is free." });
    unsubscribe();
    service.stopAll();
    await until(() => service.state().runs.every((r) => r.status !== "running"));
  });

  it("a check that fails outright is a failed step as well as a 409", async () => {
    const { service, call } = serviceFixture(shellWith().shell, fakeTurn(writes()).turn, {
      resolveGitIdentity: async () => {
        throw new Error("user.email is the work address");
      }
    });
    const res = await call("POST", "/api/auto-runs/start", {});
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/No personal git identity for the runs: user\.email is the work address/);
    expect(res.body.state?.start).toMatchObject({ status: "done", runIds: [] });
    expect(res.body.state?.start?.steps.slice(0, 3)).toEqual([
      { id: "kill_switch", status: "ok", detail: "Off." },
      { id: "identity", status: "failed", detail: "No personal git identity for the runs: user.email is the work address" },
      { id: "seats", status: "pending" }
    ]);
    service.setKillSwitch(true);
    const killed = await call("POST", "/api/auto-runs/start", {});
    expect(killed.status).toBe(409);
    expect(killed.body.state?.start?.steps[0]).toEqual({ id: "kill_switch", status: "failed", detail: "The kill switch is on." });
    expect(service.state().runs).toEqual([]);
  });

  it("gh signed in as someone else fails the identity step", async () => {
    const m = shellWith({ on: (cmd, args) => (cmd === "gh" && args[0] === "api" ? { code: 0, stdout: "someone-else\n" } : undefined) });
    const { repoDir, stateDir } = repo();
    const db = new HubDatabase(path.join(repoDir, "hub.db"));
    cleanups.unshift(() => db.close());
    seedFindings(1, db.findings);
    const service = new AutoRunService({
      repoDir,
      stateDir,
      agyBin: "agy",
      db,
      runs: new RunManager(),
      shell: m.shell,
      agentTurn: fakeTurn(writes()).turn,
      qaSweep: false,
      ensureWorkspace: () => null,
      resolveGitIdentity: async () => ({ name: "Luka", email: "luka@example.com" })
    });
    await expect(service.startRuns({})).rejects.toThrow(/signed in as someone-else/);
    expect(service.state().start?.steps[1]).toMatchObject({ id: "identity", status: "failed", detail: expect.stringMatching(/someone-else, not kljajic-luka/) });
  });

  it("Run next and Run on one finding look for a seat in the chain's order: Claude Sonnet, A1, A3", async () => {
    const lane = { configured: () => true, available: async () => true, turn: fakeTurn(untilKilled).turn };
    const { service, call, db } = serviceFixture(shellWith().shell, fakeTurn(untilKilled).turn, { claudeLane: lane });
    expect(service.state().nextSeat).toEqual({ slot: CLAUDE_SLOT });
    const queued = db.findings.list({ statuses: ["queued"] });
    const chosen = queued[2];
    const one = await call("POST", "/api/auto-runs/start", { findingId: `F${chosen.id}` });
    expect(one.status).toBe(202);
    expect((one.body.runs as { slot: number; finding: { id: number } }[])[0]).toMatchObject({ slot: CLAUDE_SLOT, finding: { id: chosen.id } });
    expect(one.body.state?.start).toMatchObject({ findingId: chosen.id, status: "done" });
    // Claude is working now, so the next single run goes to A1 and takes the top finding.
    expect(service.state().nextSeat).toEqual({ slot: 1 });
    const next = await call("POST", "/api/auto-runs/start", { max: 1 });
    expect((next.body.runs as { slot: number; finding: { id: number } }[])[0]).toMatchObject({ slot: 1, finding: { id: queued[0].id } });
    // The finding that is being fixed cannot be started twice.
    const taken = await call("POST", "/api/auto-runs/start", { findingId: chosen.id });
    expect(taken.status).toBe(200);
    expect((taken.body.reasons as { code: string; text: string }[]).at(-1)).toMatchObject({ slot: 3, code: "empty_queue", text: "That finding was already taken." });
    service.stopAll();
    await until(() => service.state().runs.every((r) => r.status !== "running"));
  });

  it("judges the Claude seat by its last reading before any Start, so the next-seat line is true from the first look", async () => {
    const soon = new Date(Date.now() + 2 * 3_600_000).toISOString();
    const accounts = {
      claudeQuotaSnapshot: () => ({ observedAt: new Date().toISOString(), windows: [{ window: "5h" as const, usedFraction: 1, resetsAt: soon }, { window: "week" as const, usedFraction: 0.3, resetsAt: soon }] }),
      claudeFiveHourLeft: () => ({ left: 0, resetsAt: soon })
    } as unknown as AccountsService;
    const lane = claudeLane(fakeTurn(writes()).turn);
    const { service } = serviceFixture(shellWith().shell, fakeTurn(writes()).turn, { claudeLane: { configured: lane.configured, available: lane.available, turn: lane.turn }, accounts });
    const state = service.state();
    const claude = state.accounts.find((a) => a.slot === CLAUDE_SLOT)!;
    expect(claude.quota).toMatchObject({ headroomPercent: 0, limiting: "5h", belowMinimum: true, neededPercent: 0 });
    // A1 is next: Claude is first in the order and under its minimum.
    expect(state.nextSeat).toEqual({ slot: 1 });
  });

  it("with the dry-run setting on, every start is a dry run whatever the request says", async () => {
    const { service, call } = serviceFixture(shellWith().shell, fakeTurn(writes()).turn, { forceDryRun: true });
    expect(service.state().dryRunOnly).toBe(true);
    const start = await call("POST", "/api/auto-runs/start", { max: 1, dryRun: false });
    expect((start.body.runs as { dryRun?: boolean }[])[0].dryRun).toBe(true);
    await until(() => service.state().runs[0]?.status === "held");
    expect(service.state().runs[0].reasons).toEqual(["Dry run: nothing pushed."]);
    expect(service.state().usedToday).toBe(0);
  });

  it("skips unconfirmed Claude without claiming or burning daily cap, and lets A3 take the run", async () => {
    const claudeAgent = fakeTurn(writes());
    const agyAgent = fakeTurn(untilKilled);
    const lane = { configured: () => false, signedIn: async () => false, available: async () => true, turn: claudeAgent.turn };
    const { service, call, db } = serviceFixture(shellWith().shell, agyAgent.turn, { claudeLane: lane });
    service.pause(1, 24);
    expect(service.state().nextSeat).toEqual({ slot: 3 });

    const next = await call("POST", "/api/auto-runs/start", { max: 1 });
    expect(next.status).toBe(202);
    expect((next.body.runs as { slot: number }[]).map((r) => r.slot)).toEqual([3]);
    expect(next.body.state?.start?.reasons).toEqual([
      { slot: CLAUDE_SLOT, code: "not_signed_in", text: "Claude is not signed in. Check your personal Claude sign-in in Usage." },
      { slot: 1, code: "paused_by_luka", text: expect.stringMatching(/^A1 is paused until /), until: expect.any(String) }
    ]);
    expect(claudeAgent.inputs).toHaveLength(0);
    expect(db.findings.list({ statuses: ["claimed", "building"] })).toHaveLength(1);
    expect(service.state().usedToday).toBe(1);

    const chosen = db.findings.list({ statuses: ["queued"] })[0];
    const specific = await call("POST", "/api/auto-runs/start", { findingId: chosen.id });
    expect(specific.status).toBe(200);
    expect(specific.body.runs).toEqual([]);
    expect((specific.body.reasons as { slot: number; code: string }[]).map((r) => `${r.slot}:${r.code}`)).toEqual([
      `${CLAUDE_SLOT}:not_signed_in`,
      "1:paused_by_luka",
      "3:working"
    ]);
    expect(db.findings.get(chosen.id)?.status).toBe("queued");
    expect(service.state().usedToday).toBe(1);

    service.stopAll();
    await until(() => service.state().runs.every((r) => r.status !== "running"));
  });

  it("refuses optimistically configured Claude when live signedIn() fails, without claiming or burning cap", async () => {
    let claudeReady = true;
    const claudeAgent = fakeTurn(writes());
    const agyAgent = fakeTurn(writes());
    const lane = {
      configured: () => claudeReady,
      signedIn: async () => {
        claudeReady = false;
        return false;
      },
      available: async () => true,
      turn: claudeAgent.turn
    };
    const { service, call, db } = serviceFixture(shellWith().shell, agyAgent.turn, { claudeLane: lane });
    service.pause(1, 24);

    const start = await call("POST", "/api/auto-runs/start", { max: 1 });
    expect(start.status).toBe(202);
    expect((start.body.runs as { slot: number }[]).map((r) => r.slot)).toEqual([3]);
    expect(start.body.state?.start?.reasons).toContainEqual({
      slot: CLAUDE_SLOT,
      code: "not_signed_in",
      text: "Claude is not signed in. Check your personal Claude sign-in in Usage."
    });
    expect(claudeAgent.inputs).toHaveLength(0);
    expect(start.body.state?.accounts.find((a) => a.slot === CLAUDE_SLOT)?.signedIn).toBe(false);
    expect(db.findings.list({ statuses: ["queued"] })).toHaveLength(2);
    await until(() => service.state().runs.every((r) => r.status !== "running"));
    expect(service.state().usedToday).toBe(1);
  });

  it("allows a Google slot whose 0% 5-hour window has passed its resetsAt, and reports the active window in quotaView", async () => {
    const fixedNow = new Date("2026-12-10T10:00:00Z");
    const m = shellWith({ quota: { 1: usage(0.75, 0), 3: usage(0.75, 0) } });
    const { service, call } = serviceFixture(m.shell, fakeTurn(writes()).turn, {
      now: () => fixedNow
    });
    service.pause(3, 24);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1], max: 1 });
    expect(start.status).toBe(202);
    expect((start.body.runs as { slot: number }[]).map((r) => r.slot)).toEqual([1]);
    await until(() => service.state().runs.every((r) => r.status !== "running"));
    const a1 = service.state().accounts.find((a) => a.slot === 1)!;
    expect(a1.quota).toMatchObject({
      headroomPercent: 75,
      limiting: "week",
      resetsAt: "2026-12-13T10:00:00.000Z",
      belowMinimum: false,
      neededPercent: 0
    });
    expect(service.state().nextSeat).toEqual({ slot: 1 });
  });
});

describe("next seat and the sweep's own trigger (agents plan, slice a)", () => {
  const seat = (slot: number, over: Partial<Parameters<typeof nextSeat>[0][number]> = {}) => ({ slot, label: slot === CLAUDE_SLOT ? "Claude" : `A${slot}`, signedIn: true, pausedUntil: null, liveRunId: null, quota: null, ...over });
  const low = { at: "", headroomPercent: 12, limiting: "5h" as const, resetsAt: null, belowMinimum: true, neededPercent: 40 };

  it("picks the first seat in the order Claude Sonnet, A1, A3 that can take a run", () => {
    // Codex is in the chain only while its switch is on (slice e).
    expect(SEAT_ORDER).toEqual([CLAUDE_SLOT, 1, 3, CODEX_SLOT]);
    expect(seatOrder(undefined, { codex: false })).toEqual([CLAUDE_SLOT, 1, 3]);
    expect(nextSeat([seat(1), seat(3), seat(CLAUDE_SLOT)])).toEqual({ slot: CLAUDE_SLOT });
    expect(nextSeat([seat(1), seat(3), seat(CLAUDE_SLOT, { quota: low })])).toEqual({ slot: 1 });
    expect(nextSeat([seat(1, { pausedUntil: "2026-12-12T19:18:00.000Z" }), seat(3), seat(CLAUDE_SLOT, { liveRunId: "claude-1" })])).toEqual({ slot: 3 });
    // A hub without the Claude lane starts at A1.
    expect(nextSeat([seat(1), seat(3)])).toEqual({ slot: 1 });
  });

  it("says why no seat is free, seat by seat", () => {
    expect(nextSeat([seat(1, { pausedUntil: "x" }), seat(3, { signedIn: false }), seat(CLAUDE_SLOT, { quota: low })])).toEqual({
      slot: null,
      reason: "No seat is free: Claude is low on quota, A1 is paused, A3 is not signed in."
    });
    expect(nextSeat([seat(1, { liveRunId: "a1-1" })])).toEqual({ slot: null, reason: "No seat is free: A1 is working." });
    expect(nextSeat([])).toEqual({ slot: null, reason: "No seat is set up on this hub." });
  });

  it("the sweep is due when main moved, never while a run is live or the kill switch is on", () => {
    const done: QaSweep = { status: "done", at: "", sha: "aaa" };
    const base = { last: done, sha: "bbb", live: false, killSwitch: false };
    expect(sweepDue(base)).toBe(true);
    expect(sweepDue({ ...base, last: null })).toBe(true);
    expect(sweepDue({ ...base, sha: "aaa" })).toBe(false);
    expect(sweepDue({ ...base, live: true })).toBe(false);
    expect(sweepDue({ ...base, killSwitch: true })).toBe(false);
    expect(sweepDue({ ...base, sha: "" })).toBe(false);
    expect(sweepDue({ ...base, last: { status: "running", at: "" } })).toBe(false);
    // A sweep that failed on this main is tried again only when Luka's Start found the queue empty.
    const failed: QaSweep = { status: "failed", at: "", sha: "aaa", reason: "no Chrome" };
    expect(sweepDue({ ...base, last: failed, sha: "aaa" })).toBe(false);
    expect(sweepDue({ ...base, last: failed, sha: "aaa", retryFailed: true })).toBe(true);
  });

  it("starts the sweep when Start finds the queue empty and after a batch settles, never while a run is live", async () => {
    let main = "main111";
    let held: (() => void) | null = null;
    const m = shellWith({
      on: (cmd, args) => (cmd === "git" && args[0] === "rev-parse" && args[1] === "origin/main" ? { code: 0, stdout: `${main}\n` } : undefined),
      hold: (cmd, args) => {
        // The first sweep waits until the test lets it go.
        if (cmd !== "node" || args[0] !== "ops/qa/shots.mjs" || !args.includes("--auto-runs") || held !== null) return;
        return new Promise<void>((resolve) => {
          held = resolve;
        });
      }
    });
    const sweeps = () => m.calls.filter((c) => c.cmd === "node" && c.args[0] === "ops/qa/shots.mjs" && c.cwd.endsWith(path.join("sweep", "tree"))).length;
    const { service, db, call } = serviceFixture(m.shell, fakeTurn(writes()).turn, { findings: 0, qaSweep: true, forceDryRun: true });
    // An empty queue: Start answers at once with its reason, and the sweep starts behind it.
    const empty = await call("POST", "/api/auto-runs/start", { max: 1 });
    expect(empty.status).toBe(200);
    expect((empty.body.reasons as { code: string }[]).map((r) => r.code)).toEqual(["empty_queue"]);
    await until(() => sweeps() === 1);
    expect(service.state().sweep?.status).toBe("running");
    // A second click while it runs does not start another.
    await call("POST", "/api/auto-runs/start", { max: 1 });
    expect(sweeps()).toBe(1);
    held?.();
    await until(() => service.state().sweep?.status === "done");
    // A run on a finding Luka adds: nothing sweeps while it is live, even though main moved.
    seedFindings(1, db.findings);
    main = "main222";
    const batch = await call("POST", "/api/auto-runs/start", { max: 1 });
    expect((batch.body.runs as unknown[]).length).toBe(1);
    expect(await service.sweepIfDue()).toBe(false);
    await until(() => service.state().runs[0]?.status === "held");
    // The batch settled and main moved since the last sweep: the QA kit looks again.
    await until(() => sweeps() === 2);
    await until(() => service.state().sweep?.status === "done" && service.state().sweep?.sha === "main222");
    // Same main, nothing live: not due.
    expect(await service.sweepIfDue()).toBe(false);
    expect(sweeps()).toBe(2);
  });
});

describe("queue from a thread (agents plan, slice a)", () => {
  it("adds the thread and the message as one evidence line, and keeps dedup and scoring", async () => {
    const plain = frictionFinding({ note: "Resume is hidden below the fold", route: "/thread" }) as FindingInput;
    const fromThread = frictionFinding({ note: "Resume is hidden below the fold", route: "/thread", threadId: "t-123", messageId: "m-9" }) as FindingInput;
    expect(fromThread.evidence.split("\n").at(-1)).toBe("From thread t-123, message m-9");
    expect(plain.evidence).not.toMatch(/From thread/);
    const { evidence: _a, ...restPlain } = plain;
    const { evidence: _b, ...restThread } = fromThread;
    expect(restThread).toEqual(restPlain);
    // Ids are reduced to plain characters, so a note cannot smuggle lines into the evidence.
    expect((frictionFinding({ note: "Resume is hidden", route: "/", threadId: "t-1\nRoute: /evil" }) as FindingInput).evidence).toMatch(/From thread t-1Route:evil$/);

    const { call } = serviceFixture(shellWith().shell, fakeTurn(writes()).turn, { findings: 0 });
    const first = await call("POST", "/api/findings/friction", { note: "Resume is hidden below the fold", route: "/thread", threadId: "t-123", messageId: "m-9" });
    expect(first.status).toBe(201);
    const id = (first.body.finding as { id: number }).id;
    const again = await call("POST", "/api/findings/friction", { note: "resume is hidden below the fold", route: "/thread" });
    expect(again.body).toMatchObject({ created: false, finding: { id, frequency: 2 } });
    const detail = await call("GET", `/api/findings/${id}`);
    expect((detail.body.observations as { evidence: string }[]).at(-1)?.evidence).toMatch(/From thread t-123, message m-9$/);
  });
});
