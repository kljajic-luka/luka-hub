import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentTurn } from "../src/autoRun/agentTurn.js";
import type { FindingStore } from "../src/autoRun/findings.js";
import { MIN_QUOTA_HEADROOM, quotaDelta, quotaRoom, quotaSpent, readingFromClaudeSnapshot, readingFromUsage } from "../src/autoRun/quota.js";
import { AutoRunner, RunnerError, type Shell } from "../src/autoRun/runner.js";
import { fakeReviewer, fakeShell, fakeTurn, seedFindings, writes } from "./helpers/autoRunFakes.js";

/** ADR 0032 slice 3, report R5: quota is per account, so one account with room still starts while another waits. */

const now = new Date("2026-12-09T10:00:00Z");

/** What `agy usage --json` prints; fractions are what is LEFT. */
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
          },
          { name: "Claude and GPT models", description: "Models within this group: Claude Opus 5.5", buckets: [{ window: "5h", remaining_fraction: 0.01, reset_time: "2026-12-09T14:00:00Z" }] }
        ]
      }
    }
  });

describe("reading and judging a quota", () => {
  it("takes the smallest share left across the model's group, not another group's", () => {
    const r = readingFromUsage(JSON.parse(usage(0.8, 0.25)), "Gemini 4 Hydrogen", now)!;
    expect(r.group).toBe("Gemini Models");
    expect(r.limiting).toBe("5h");
    expect(r.headroom).toBeCloseTo(0.25);
    expect(readingFromUsage(JSON.parse(usage(0, 0.9)), "Gemini 4 Hydrogen", now)).toMatchObject({ limiting: "week" });
    expect(readingFromUsage({}, "Gemini 4 Hydrogen", now)).toBeNull();
  });

  it("requires some quota in the limiting window and says which window and when it resets", () => {
    expect(MIN_QUOTA_HEADROOM).toBe(0);
    expect(quotaRoom(readingFromUsage(JSON.parse(usage(0.001, 0.5)), "Gemini 4 Hydrogen", now)!).ok).toBe(true);
    const low = quotaRoom(readingFromUsage(JSON.parse(usage(0, 0.9)), "Gemini 4 Hydrogen", now)!);
    expect(low.ok).toBe(false);
    expect(low.reason).toBe("the Gemini Models weekly window has 0% left, it resets 2026-12-13T10:00:00.000Z");
    expect(quotaRoom(readingFromUsage(JSON.parse(usage(0.9, 0)), "Gemini 4 Hydrogen", now)!).reason).toMatch(/^the Gemini Models 5-hour window has 0% left/);

    const afterFiveHourReset = new Date("2026-12-09T14:00:00Z");
    expect(quotaRoom(readingFromUsage(JSON.parse(usage(0.9, 0)), "Gemini 4 Hydrogen", now)!, MIN_QUOTA_HEADROOM, afterFiveHourReset)).toEqual({ ok: true });

    const stillBlockedByWeek = quotaRoom(readingFromUsage(JSON.parse(usage(0, 0)), "Gemini 4 Hydrogen", now)!, MIN_QUOTA_HEADROOM, afterFiveHourReset);
    expect(stillBlockedByWeek).toMatchObject({
      ok: false,
      blocking: { window: "week", left: 0, min: 0 }
    });
    expect(stillBlockedByWeek.reason).toBe("the Gemini Models weekly window has 0% left, it resets 2026-12-13T10:00:00.000Z");

    const afterAllResets = new Date("2026-12-13T10:00:00Z");
    expect(quotaRoom(readingFromUsage(JSON.parse(usage(0, 0)), "Gemini 4 Hydrogen", now)!, MIN_QUOTA_HEADROOM, afterAllResets)).toEqual({ ok: true });
  });

  it("shows what a run spent per window, and ignores a window that reset in between", () => {
    const before = readingFromUsage(JSON.parse(usage(0.8, 0.5)), "Gemini 4 Hydrogen", now)!;
    const after = readingFromUsage(JSON.parse(usage(0.74, 0.9)), "Gemini 4 Hydrogen", now)!;
    expect(quotaSpent(before, after)).toEqual([{ window: "week", points: 6 }]);
    expect(quotaSpent(undefined, after)).toEqual([]);
  });

  it("treats reset epoch shifts as reset/unknown even when usedFraction rises, and handles Claude snapshots", () => {
    const before = readingFromUsage(JSON.parse(usage(0.9, 0.5)), "Gemini 4 Hydrogen", now)!;
    const afterShift = readingFromUsage(
      {
        command: {
          data: {
            groups: [
              {
                name: "Gemini Models",
                description: "Gemini 4 Hydrogen",
                buckets: [
                  { window: "weekly", remaining_fraction: 0.85, reset_time: "2026-12-20T10:00:00Z" },
                  { window: "5h", remaining_fraction: 0.4, reset_time: "2026-12-09T19:00:00Z" }
                ]
              }
            ]
          }
        }
      },
      "Gemini 4 Hydrogen",
      new Date("2026-12-09T11:00:00Z")
    )!;
    const d = quotaDelta(before, afterShift);
    expect(d.status).toBe("reset");
    expect(d.weeklyPoints).toBeNull();
    expect(d.fiveHourPoints).toBeNull();
    expect(quotaSpent(before, afterShift)).toEqual([]);

    const cBefore = readingFromClaudeSnapshot({
      observedAt: "2026-12-09T10:00:00Z",
      windows: [
        { window: "5h", usedFraction: 0.2, resetsAt: "2026-12-09T14:00:00Z" },
        { window: "week", usedFraction: 0.3, resetsAt: "2026-12-13T10:00:00Z" }
      ]
    })!;
    const cAfter = readingFromClaudeSnapshot({
      observedAt: "2026-12-09T10:05:00Z",
      windows: [
        { window: "5h", usedFraction: 0.24, resetsAt: "2026-12-09T14:00:00Z" },
        { window: "week", usedFraction: 0.315, resetsAt: "2026-12-13T10:00:00Z" }
      ]
    })!;
    const cd = quotaDelta(cBefore, cAfter);
    expect(cd.status).toBe("measured");
    expect(cd.weeklyPoints).toBe(1.5);
    expect(cd.fiveHourPoints).toBe(4);
  });
});

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** Both signed-in accounts, each answering `agy usage --json` for its own HOME. */
function setup(readings: Record<number, () => { code: number; stdout?: string } | undefined>, agent: AgentTurn, findings: FindingStore = seedFindings(3), log?: (line: string) => void) {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-quota-"));
  tmpDirs.push(repoDir);
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  for (const n of [1, 3]) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { "1": "a1@example.com", "3": "a3@example.com" } }));
  const usageCalls: number[] = [];
  const m = fakeShell({
    numstat: "12\t3\tapps/web/src/App.tsx\n",
    on: (cmd, args, opts) => {
      if (cmd !== "agy" || args[0] !== "usage") return undefined;
      const slot = Number(/agy-accounts\/(\d)$/.exec(opts.env?.HOME ?? "")?.[1]);
      usageCalls.push(slot);
      return readings[slot]?.() ?? { code: 1, stdout: "" };
    }
  });
  const runner = new AutoRunner({
    repoDir,
    stateDir,
    agyBin: "agy",
    gitIdentity: { name: "Luka", email: "luka@example.com" },
    shell: m.shell as Shell,
    agentTurn: agent,
    ciPollMs: 5,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    now: () => now,
    owner: "hub",
    findings,
    qaSweep: false,
    dryRun: true,
    ...(log ? { log } : {}),
    reviewer: fakeReviewer().reviewer
  });
  return { runner, findings, usageCalls, m };
}

const ok = (week: number, fiveHour: number) => () => ({ code: 0, stdout: usage(week, fiveHour) });

describe("the per-account headroom check", () => {
  it("skips an account with nothing left in its limiting window while the other still claims", async () => {
    const agent = fakeTurn(writes());
    const { runner, findings, usageCalls } = setup({ 1: ok(0.8, 0.4), 3: ok(0, 0.9) }, agent.turn);
    const batch = await runner.startBatch([1, 3], 3);
    expect(batch.runs.map((r) => r.slot)).toEqual([1]);
    expect(batch.skipped).toEqual(["A3: the Gemini Models weekly window has 0% left, it resets 2026-12-13T10:00:00.000Z, so it did not start."]);
    expect(usageCalls.slice(0, 2)).toEqual([1, 3]);
    await batch.done;
    // One finding was claimed, the rest stay in the queue for the account that waits.
    expect(findings.counts().queued).toBeGreaterThanOrEqual(1);
    expect(runner.lastQuota(3)?.headroom).toBeCloseTo(0);
  });

  it("looks at the 5-hour window too, and a slot with 1% left starts", async () => {
    const agent = fakeTurn(writes());
    const { runner } = setup({ 1: ok(0.9, 0), 3: ok(0.01, 0.01) }, agent.turn);
    const batch = await runner.startBatch([1, 3], 3);
    expect(batch.runs.map((r) => r.slot)).toEqual([3]);
    expect(batch.skipped[0]).toMatch(/^A1: the Gemini Models 5-hour window has 0% left/);
    await batch.done;
  });

  it("starts nothing and claims nothing when every account is low", async () => {
    const agent = fakeTurn(writes());
    const { runner, findings } = setup({ 1: ok(0, 0.9), 3: ok(0.9, 0) }, agent.turn);
    const batch = await runner.startBatch([1, 3], 3);
    expect(batch.runs).toEqual([]);
    expect(batch.skipped).toHaveLength(2);
    expect(agent.inputs).toHaveLength(0);
    expect(findings.counts()).toMatchObject({ queued: 3, claimed: 0, building: 0 });
  });

  it("starts an account whose usage cannot be read (the pushback pause stays the backstop) and logs it", async () => {
    const agent = fakeTurn(writes());
    const logs: string[] = [];
    const { runner } = setup({ 1: () => ({ code: 1, stdout: "" }), 3: () => ({ code: 0, stdout: "not json" }) }, agent.turn, seedFindings(3), (l) => logs.push(l));
    const batch = await runner.startBatch([1, 3], 3);
    expect(batch.runs.map((r) => r.slot)).toEqual([1, 3]);
    expect(logs.filter((l) => /could not read its quota/.test(l))).toHaveLength(2);
    await batch.done;
  });

  it("does not read the quota of a paused account, and the pause still wins", async () => {
    const agent = fakeTurn(writes());
    const { runner, usageCalls } = setup({ 1: ok(0.9, 0.9), 3: ok(0.9, 0.9) }, agent.turn);
    runner.ledger.pause(3, 24, "quota");
    const batch = await runner.startBatch([1, 3], 3);
    expect(batch.runs.map((r) => r.slot)).toEqual([1]);
    expect(batch.skipped[0]).toMatch(/^A3 is paused until /);
    expect(usageCalls.slice(0, 1)).toEqual([1]);
    await batch.done;
  });

  it("reads the quota with the account's own HOME, never the host's", async () => {
    const agent = fakeTurn(writes());
    const { runner, m } = setup({ 1: ok(0.9, 0.9) }, agent.turn);
    await (await runner.startBatch([1], 1)).done;
    const call = m.calls.find((c) => c.cmd === "agy" && c.args[0] === "usage");
    expect(call?.args).toEqual(["usage", "--json"]);
  });

  it("records the reading before and after a run on its ledger record", async () => {
    const agent = fakeTurn(writes());
    let n = 0;
    const { runner } = setup({ 1: () => ({ code: 0, stdout: n++ === 0 ? usage(0.8, 0.9) : usage(0.74, 0.8) }) }, agent.turn);
    const rec = await runner.runOne(1, "");
    const done = runner.ledger.get(rec.id)!;
    expect(done.quota?.before?.headroom).toBeCloseTo(0.8);
    expect(done.quota?.after?.headroom).toBeCloseTo(0.74);
    expect(quotaSpent(done.quota?.before, done.quota?.after)).toEqual([
      { window: "5h", points: 10 },
      { window: "week", points: 6 }
    ]);
  });

  it("a single run on a low account is refused the same way", async () => {
    const agent = fakeTurn(writes());
    const { runner, findings } = setup({ 1: ok(0, 0.9) }, agent.turn);
    await expect(runner.runOne(1, "")).rejects.toThrow(RunnerError);
    await expect(runner.runOne(1, "")).rejects.toThrow(/has 0% left/);
    expect(findings.counts().claimed).toBe(0);
  });
});
