import { describe, expect, it } from "vitest";
import type { AutoRunAccountView, AutoRunEndView, AutoRunState, AutoRunView } from "../src/types.ts";
import {
  actionReducer,
  budgetUse,
  CLAUDE_SLOT,
  CODEX_SLOT,
  cohortDisplay,
  compactTokens,
  createAttentionTimer,
  diffBudget,
  elapsed,
  failoverLine,
  frictionReply,
  laneLabel,
  phaseIndex,
  pillSummary,
  queueLine,
  quotaLine,
  quotaSpentLine,
  receiptLines,
  reasonLine,
  repairLine,
  restartLine,
  runTopic,
  seenIds,
  shotCaption,
  shotUrl,
  spendLine,
  statusWords,
  steerCopy,
  sweepLine,
  timeline,
  VERDICT_OPTIONS
} from "../src/utils/autoRunSupervisor.ts";

function run(overrides: Partial<AutoRunView> = {}): AutoRunView {
  return {
    id: "a1-x",
    slot: 1,
    startedAt: "2026-12-08T09:00:00.000Z",
    status: "running",
    phase: "building",
    day: "today",
    live: true,
    external: false,
    hasWorktree: true,
    canStop: true,
    canSteer: true,
    canDiscard: false,
    canRevert: false,
    needsYou: false,
    end: null,
    agent: { engine: "antigravity", family: "Gemini", model: "Gemini 4 Hydrogen", effort: "high" },
    ...overrides
  };
}

/** An ending as the server sends it. */
const ended = (kind: AutoRunEndView["kind"], sentence: string, group: AutoRunEndView["group"], more: Partial<AutoRunEndView> = {}): AutoRunEndView => ({ kind, sentence, group, ...more });

function state(runs: AutoRunView[], overrides: Partial<AutoRunState> = {}): AutoRunState {
  return {
    enabled: true,
    at: "2026-12-08T10:00:00.000Z",
    killSwitch: false,
    cap: 3,
    capSource: "default",
    usedToday: runs.length,
    accounts: [],
    runs,
    ...overrides
  };
}

describe("auto-run pill", () => {
  it("says how many agents are building, and breathes only then", () => {
    const s = pillSummary(state([run(), run({ id: "a2", slot: 2 }), run({ id: "a3", slot: 3, phase: "waiting-ci" })]))!;
    expect(s).toMatchObject({ tone: "building", label: "3 agents building", short: "3", breathing: true });
  });

  it("does not breathe when every run only waits on CI", () => {
    const s = pillSummary(state([run({ phase: "waiting-ci" })]))!;
    expect(s).toMatchObject({ label: "A1 waiting for CI", breathing: false });
  });

  it("says a run is in review while Claude reads its diff (ADR 0032)", () => {
    expect(pillSummary(state([run({ phase: "reviewing" })]))).toMatchObject({ label: "A1 in review", breathing: false });
  });

  it("puts what needs Luka ahead of running work", () => {
    const s = pillSummary(state([run(), run({ id: "a2", slot: 2, status: "ready", needsYou: true })]))!;
    expect(s).toMatchObject({ tone: "attention", label: "A2 needs you", short: "A2", breathing: false });
  });

  it("counts today's merges when nothing runs, and ignores dry runs", () => {
    const s = pillSummary(
      state([
        run({ status: "merged", phase: undefined }),
        run({ id: "a2", slot: 2, status: "merged", phase: undefined }),
        run({ id: "d", slot: 3, status: "merged", dryRun: true, phase: undefined }),
        run({ id: "y", status: "merged", day: "yesterday", phase: undefined })
      ])
    )!;
    expect(s).toMatchObject({ tone: "calm", label: "2 merged today" });
  });

  it("shows the kill switch first, and a quiet label when nothing happened", () => {
    expect(pillSummary(state([run()], { killSwitch: true }))!.label).toBe("Auto-runs stopped");
    expect(pillSummary(state([]))).toMatchObject({ tone: "idle", label: "Auto-runs", short: "" });
    expect(pillSummary(null)).toBeNull();
  });
});

describe("auto-run timeline and receipts", () => {
  it("groups finished runs by day, newest first, and leaves live ones to the cards", () => {
    const groups = timeline(
      state([
        run({ id: "live" }),
        run({ id: "old", status: "held", startedAt: "2026-12-08T08:00:00.000Z" }),
        run({ id: "new", status: "merged", startedAt: "2026-12-08T09:30:00.000Z" }),
        run({ id: "y", status: "failed", day: "yesterday" })
      ])
    );
    expect(groups.map((g) => [g.label, g.runs.map((r) => r.id)])).toEqual([
      ["Today", ["new", "old"]],
      ["Yesterday", ["y"]]
    ]);
  });

  it("writes a phone-sized receipt with the PR, commit, notice and promise", () => {
    const lines = receiptLines(
      run({
        status: "merged",
        prUrl: "https://github.com/kljajic-luka/luka-hub/pull/41",
        mergeCommit: "abcdef1234",
        notice: "You can now resume from the brief.",
        claim: { topic: "Resume", promise: "Today, when I open the hub, I have to scroll." },
        steers: [{ at: "x", message: "y" }]
      })
    );
    expect(lines).toEqual([
      "Merged as PR #41, commit abcdef1.",
      "You can now resume from the brief.",
      "Today, when I open the hub, I have to scroll.",
      "Steered 1 time."
    ]);
  });

  it("draws the ending the server decided: its sentence on the row, its detail in the receipt (ADR 0065)", () => {
    const sentence = "The fix is in the auto-runner itself, which a run may not change.";
    const detail = "The run is marked stopped before the push is read.";
    const held = run({ status: "held", reasons: [sentence], end: ended("protected", sentence, "needs-you", { detail, action: "fix" }) });
    expect(statusWords(held)).toEqual({ label: "Needs you", tone: "warn" });
    expect(reasonLine(held)).toBe(sentence);
    // The reason that only repeats the sentence is not shown twice.
    expect(receiptLines(held)).toEqual([sentence, detail]);
    const kept = run({ status: "held", reasons: ["Touches STATE.md (protected)."], end: ended("protected", sentence, "needs-you") });
    expect(receiptLines(kept)).toEqual([sentence, "Touches STATE.md (protected)."]);
  });

  it("three truths that used to be one \"No change\" read differently", () => {
    const fixed = run({ status: "held", end: ended("already-fixed", "Already fixed in #248", "fixed", { fixedBy: "#248", action: "still-happens" }) });
    const second = run({ status: "held", end: ended("second-opinion", "Gemini could not make it happen. Another agent tries.", "again") });
    const decision = run({ status: "held", end: ended("decision", "Should the brief open the last thread or the newest one?", "needs-you", { action: "answer" }) });
    expect([fixed, second, decision].map((r) => statusWords(r))).toEqual([
      { label: "Already fixed", tone: "ok" },
      { label: "Second opinion", tone: "idle" },
      { label: "Needs you", tone: "warn" }
    ]);
    expect([fixed, second, decision].map(reasonLine)).toEqual([
      "Already fixed in #248",
      "Gemini could not make it happen. Another agent tries.",
      "Should the brief open the last thread or the newest one?"
    ]);
    for (const r of [fixed, second, decision]) expect(receiptLines(r).join(" ")).not.toMatch(/No change|Held/);
  });

  it("names the other endings without status words of its own", () => {
    expect(statusWords(run({ status: "merged", end: ended("undone", "Undone", "quiet"), revert: { status: "merged", at: "x", mergeCommit: "1234567890" } })).label).toBe("Undone");
    expect(statusWords(run({ status: "ready", end: ended("pr-open", "The checks on GitHub stayed red.", "needs-you", { action: "look" }) }))).toEqual({ label: "PR ready", tone: "warn" });
    expect(statusWords(run({ status: "held", dryRun: true, end: ended("dry-run", "Dry run. Nothing was pushed.", "quiet") })).label).toBe("Dry run");
    expect(statusWords(run({ status: "failed", end: ended("retry", "The agent ran out of time. Another try starts by itself.", "again") }))).toEqual({ label: "Trying again", tone: "idle" });
    expect(statusWords(run({ status: "stopped", end: ended("stopped", "Stopped", "quiet", { action: "try-again" }) }))).toEqual({ label: "Stopped", tone: "idle" });
    expect(receiptLines(run({ status: "ready", prUrl: "https://github.com/o/r/pull/9", end: ended("pr-open", "The checks on GitHub stayed red.", "needs-you") }))).toEqual([
      "The checks on GitHub stayed red.",
      "PR #9 is open."
    ]);
    // A run that is still going has no ending yet.
    expect(statusWords(run())).toEqual({ label: "Running", tone: "live" });
    expect(reasonLine(run())).toBeNull();
  });

  it("names the topic from the claim, then the title, then the finding", () => {
    const finding = { id: 4, fence: 1, title: "Resume takes a scroll" };
    expect(runTopic(run({ claim: { topic: "Claimed" }, title: "Title", finding }))).toBe("Claimed");
    expect(runTopic(run({ title: "Title", finding }))).toBe("Title");
    expect(runTopic(run({ finding }))).toBe("Resume takes a scroll");
    expect(runTopic(run())).toBe("Reading its finding");
    expect(runTopic(run({ status: "held", lane: "day-one" }))).toBe("Auto-run");
  });

  it("sums up the finding queue and the QA kit's last sweep", () => {
    const findings = { queued: 4, waitingForBrowser: 3, needsLuka: 1, claimed: 2, resolved: 5, next: [], needsYou: [] };
    expect(queueLine(state([], { findings }))).toBe("1 ready to claim · 2 being fixed · 1 needs you · 3 wait for browser proofs");
    expect(queueLine(state([], { findings: { ...findings, queued: 0, waitingForBrowser: 0, needsLuka: 0, claimed: 0 } }))).toBe("Nothing to claim");
    expect(queueLine(state([]))).toBe("");
    const now = new Date("2026-12-08T10:00:00.000Z");
    expect(sweepLine(state([], { sweep: { status: "done", at: "2026-12-08T09:48:00.000Z", issues: 2, created: 1 } }), now)).toBe("The QA kit checked main 12 min ago: 2 issues, 1 new.");
    expect(sweepLine(state([], { sweep: { status: "running", at: "2026-12-08T09:59:00.000Z" } }), now)).toBe("The QA kit is checking main…");
    expect(sweepLine(state([], { sweep: { status: "failed", at: "2026-12-08T07:00:00.000Z", reason: "no Chrome" } }), now)).toBe("The QA kit could not check main 3 h ago: no Chrome");
    expect(sweepLine(state([]), now)).toBeNull();
  });

  it("marks only runs that wait on Luka as seen", () => {
    expect(seenIds(state([run({ id: "a", needsYou: true, status: "ready" }), run({ id: "b" })]))).toEqual(["a"]);
  });
});

describe("auto-run helpers", () => {
  it("formats elapsed time calmly", () => {
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T09:00:30.000Z")).toBe("now");
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T09:04:10.000Z")).toBe("4 min");
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T10:12:00.000Z")).toBe("1 h 12 min");
    expect(elapsed("2026-12-08T09:00:00.000Z", "2026-12-08T11:00:00.000Z")).toBe("2 h");
  });

  it("orders phases from getting ready to merging", () => {
    expect(phaseIndex("preparing")).toBe(0);
    expect(phaseIndex("reviewing")).toBe(5);
    expect(phaseIndex("merging")).toBe(6);
    expect(phaseIndex(undefined)).toBe(-1);
  });

  it("tells Luka what a steer does, live or resumed", () => {
    expect(steerCopy(run()).hint).toMatch(/pauses, reads this, and carries on/);
    expect(steerCopy(run({ status: "stopped" })).hint).toMatch(/picks up where it stopped/);
  });

  it("tracks each button as pending, then done or failed with a reason", () => {
    let s = actionReducer({}, { type: "start", key: "stop:a1" });
    expect(s["stop:a1"]).toEqual({ status: "pending" });
    s = actionReducer(s, { type: "fail", key: "stop:a1", error: "Network down" });
    expect(s["stop:a1"]).toEqual({ status: "failed", error: "Network down" });
    s = actionReducer(s, { type: "start", key: "stop:a1" });
    s = actionReducer(s, { type: "done", key: "stop:a1" });
    expect(s).toEqual({});
  });
});

describe("merge train and budget (ADR 0028)", () => {
  it("measures the fullest budget and warns from 80 %", () => {
    expect(diffBudget(run())).toBeNull();
    // Runs from before the production split show the total against 600 lines and 40 files.
    expect(diffBudget(run({ diff: { lines: 300, files: 3 } }))).toEqual({ label: "300 of 600 lines · 3 of 40 files", ratio: 0.5, tone: "ok" });
    expect(diffBudget(run({ diff: { lines: 100, files: 33 } }))?.tone).toBe("warn");
    expect(diffBudget(run({ diff: { lines: 891, files: 4 } }))).toMatchObject({ ratio: 1, tone: "over" });
    expect(diffBudget(run({ diff: { lines: 50, files: 2 } }), { lines: 60, files: 40 })?.tone).toBe("warn");
  });

  it("shows the production budget first (ADR 0032)", () => {
    const d = (productionLines: number, productionFiles: number, lines: number, files: number) => run({ diff: { lines, files, productionLines, productionFiles } });
    expect(diffBudget(d(120, 2, 300, 4))).toEqual({ label: "120 of 300 production lines · 2 of 6 files · 300 of 600 in total", ratio: 0.5, tone: "ok" });
    expect(diffBudget(d(250, 2, 300, 4))?.tone).toBe("warn");
    expect(diffBudget(d(100, 7, 300, 9))).toMatchObject({ ratio: 1, tone: "over" });
    // An older server sends no production limits: the total only.
    expect(diffBudget(d(120, 2, 300, 4), { lines: 800, files: 40 })?.label).toBe("300 of 800 lines · 4 of 40 files");
  });

  it("names the repair turn", () => {
    expect(repairLine(run())).toBeNull();
    const repairing = run({ repairing: "Fixing a red check: npm run lint failed", repairs: [{ at: "x", kind: "checks", summary: "Fixing a red check: npm run lint failed" }] });
    expect(repairLine(repairing)).toBe("Repair 1 of 2: Fixing a red check: npm run lint failed");
  });

  it("puts the diff and the repairs in the receipt", () => {
    const merged = run({
      status: "merged",
      phase: undefined,
      prUrl: "https://github.com/o/r/pull/42",
      diff: { lines: 547, files: 4 },
      repairs: [{ at: "x", kind: "conflict", summary: "Resolving conflicts with main in App.tsx", endedAt: "y" }]
    });
    expect(receiptLines(merged)).toEqual([
      "Merged as PR #42.",
      "Changed 547 lines in 4 files.",
      "The runner sent it back once: Resolving conflicts with main in App.tsx."
    ]);
  });

  it("captions and links screenshots", () => {
    expect(shotCaption({ file: "home-390-dark.png", width: 390, theme: "dark" })).toBe("390 px, dark");
    expect(shotCaption({ file: "sheet open.png" })).toBe("sheet open");
    expect(shotUrl("a1-x", "home 390.png")).toBe("/api/auto-runs/a1-x/shots/home%20390.png");
  });
});

describe("this got in my way", () => {
  it("says where the note went", () => {
    expect(frictionReply({ label: "F3", status: "queued", frequency: 1 }, true)).toBe("Added as F3. The next auto-run batch can take it.");
    expect(frictionReply({ label: "F3", status: "queued", frequency: 2 }, false)).toBe("Already in the queue as F3; now seen 2 times, so it moves up.");
    expect(frictionReply({ label: "F3", status: "declined", frequency: 4 }, false)).toMatch(/already declined.*stays closed/);
    expect(frictionReply({ label: "F9", status: "needs-luka", frequency: 1 }, true)).toMatch(/decision you declined/);
  });
});

describe("the token budget on the card (ADR 0032, slice 3)", () => {
  const now = (tokens: { input: number; output: number }, toolCalls: number, stage: "agent" | "repair" | "wrap-up" = "agent") => ({
    stage,
    startedAt: "2026-12-08T09:00:00.000Z",
    tokens: { ...tokens, thinking: 0, cacheRead: 0 },
    toolCalls,
    ceilings: { inputTokens: 900_000, outputTokens: 130_000, toolCalls: 200, timeMs: 45 * 60_000 }
  });
  const live = (n: ReturnType<typeof now>) => run({ usage: { turns: [], total: { input: 0, output: 0, thinking: 0, cacheRead: 0 }, toolCalls: 0, now: n } });

  it("shows the running turn against its ceilings, with the report's target as a tick on the bar", () => {
    const use = budgetUse(live(now({ input: 212_000, output: 31_000 }, 74)))!;
    expect(use.label).toBe("212k of 900k input · 31k of 130k output · 74 of 200 tool calls");
    expect(use.ratio).toBeCloseTo(0.37, 2);
    expect(use.tone).toBe("ok");
    expect(use.targetAt).toBeCloseTo(0.1);
    expect(use.pastTarget).toBe(true);
    expect(budgetUse(live(now({ input: 40_000, output: 5_000 }, 12)))!.pastTarget).toBe(false);
  });

  it("warns from 80% of any ceiling and turns over at the ceiling; the fullest one counts", () => {
    expect(budgetUse(live(now({ input: 100_000, output: 105_000 }, 10)))).toMatchObject({ tone: "warn" });
    expect(budgetUse(live(now({ input: 100_000, output: 10_000 }, 200)))).toMatchObject({ tone: "over", ratio: 1 });
  });

  it("shows nothing for a run that is not running, or has no usage yet", () => {
    expect(budgetUse(run())).toBeNull();
    expect(budgetUse({ ...live(now({ input: 1, output: 1 }, 1)), status: "merged" })).toBeNull();
  });

  it("reads 1.2M and 212k the way the board does", () => {
    expect([compactTokens(1_150_000), compactTokens(212_345), compactTokens(4_200), compactTokens(380)]).toEqual(["1.2M", "212k", "4.2k", "380"]);
  });

  it("puts what the turns used, and the account's quota change, in the receipt", () => {
    const done = run({
      status: "merged",
      usage: { turns: [{ stage: "agent", tokens: { input: 380_000, output: 70_000, thinking: 30_000, cacheRead: 9_000_000 }, toolCalls: 130, durationMs: 600_000 }], total: { input: 380_000, output: 70_000, thinking: 30_000, cacheRead: 9_000_000 }, toolCalls: 130 },
      quota: {
        before: { at: "x", group: "Gemini Models", headroom: 0.8, limiting: "week", windows: [{ window: "week", usedFraction: 0.2, resetsAt: null }, { window: "5h", usedFraction: 0.1, resetsAt: null }] },
        after: { at: "y", group: "Gemini Models", headroom: 0.74, limiting: "week", windows: [{ window: "week", usedFraction: 0.26, resetsAt: null }, { window: "5h", usedFraction: 0.05, resetsAt: null }] }
      }
    });
    expect(spendLine(done)).toBe("Used 380k input and 70k output tokens over one turn and 130 tool calls. The report's target for a fix is about 90k and 14k; the ceiling is 1.2M and 170k for the whole attempt.");
    // The 5-hour window reset in between, so it has no honest difference.
    expect(quotaSpentLine(done)).toBe("Weekly window 6 points of the account's quota (it also counts anything else the account did meanwhile).");
    expect(receiptLines(done)).toEqual(expect.arrayContaining([spendLine(done)!, quotaSpentLine(done)!]));
    expect(spendLine(run({ status: "merged" }))).toBeNull();
  });
});

describe("the quota under an account card", () => {
  const account = (quota: AutoRunAccountView["quota"]): AutoRunAccountView => ({ slot: 3, label: "A3", email: "a3@example.com", signedIn: true, finding: null, pausedUntil: null, pauseReason: null, liveRunId: null, quota });
  const at = new Date("2026-12-09T10:00:00");

  it("says what is left, and warns that a run is waiting when it is under the minimum", () => {
    const ok = quotaLine(account({ at: "x", headroomPercent: 41, limiting: "week", resetsAt: "2026-12-13T10:00:00", belowMinimum: false }), at)!;
    expect(ok.tone).toBe("ok");
    const resetDate = new Date("2026-12-13T10:00:00").toLocaleDateString([], { month: "short", day: "numeric" });
    expect(ok.text).toContain(`41% of the weekly Gemini window left, resets ${resetDate}`);
    const low = quotaLine(account({ at: "x", headroomPercent: 13, limiting: "5h", resetsAt: null, belowMinimum: true }), at)!;
    expect(low).toEqual({ text: "Waiting for quota: 13% left in the 5-hour window, a run needs 20%.", tone: "warn" });
    expect(quotaLine(account(null), at)).toBeNull();
  });

  it("names Claude's own window and its higher minimum on the Claude lane (ADR 0053)", () => {
    const claude = (quota: AutoRunAccountView["quota"]): AutoRunAccountView => ({ ...account(quota), slot: CLAUDE_SLOT, label: "Claude", email: null });
    expect(quotaLine(claude({ at: "x", headroomPercent: 62, limiting: "5h", resetsAt: null, belowMinimum: false, neededPercent: 40 }), at)).toEqual({ text: "62% of the 5-hour Claude window left.", tone: "ok" });
    expect(quotaLine(claude({ at: "x", headroomPercent: 31, limiting: "5h", resetsAt: null, belowMinimum: true, neededPercent: 40 }), at)).toEqual({
      text: "Waiting for quota: 31% left in the 5-hour window, a run needs 40%.",
      tone: "warn"
    });
    expect([1, 2, 3, CLAUDE_SLOT].map(laneLabel)).toEqual(["A1", "A2", "A3", "Claude"]);
    expect(pillSummary(state([run({ id: "c", slot: CLAUDE_SLOT, status: "ready", needsYou: true })]))).toMatchObject({ label: "Claude needs you", short: "Claude" });
  });

  it("names the Codex seat and its window (ADR 0057, slice e)", () => {
    const codex: AutoRunAccountView = { ...account({ at: "x", headroomPercent: 80, limiting: "week", resetsAt: null, belowMinimum: false, neededPercent: 0 }), slot: CODEX_SLOT, label: "Codex", email: null };
    expect(laneLabel(CODEX_SLOT)).toBe("Codex");
    expect(quotaLine(codex, at)).toEqual({ text: "80% of the weekly Codex window left.", tone: "ok" });
  });
});

describe("a run that moved seats, and the restart after a reset (ADR 0057, slice e)", () => {
  const moved = (wip: "committed" | "uncommitted" | "none") => run({ slot: 1, failover: { at: new Date(2026, 11, 13, 14, 2).toISOString(), from: CLAUDE_SLOT, to: 1, reason: "Claude's limit was reached.", wip } });
  const time = new Date(2026, 11, 13, 14, 2).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  it("says the move in one line, with the reason and where the work went", () => {
    expect(failoverLine(moved("committed"))).toBe(`Moved from Claude to A1 at ${time}. Claude's limit was reached. Its work so far is one commit on the run's branch, not pushed.`);
    expect(failoverLine(moved("uncommitted"))).toBe(`Moved from Claude to A1 at ${time}. Claude's limit was reached. Its work so far stayed in the worktree, uncommitted.`);
    expect(failoverLine(moved("none"))).toBe(`Moved from Claude to A1 at ${time}. Claude's limit was reached.`);
    expect(failoverLine(run())).toBeNull();
  });

  it("shows a waiting restart plainly, and a missed, unknown or failed one as a warning", () => {
    const line = (state: NonNullable<AutoRunView["restart"]>["state"]) => restartLine(run({ restart: { state, text: `${state} text` } }));
    expect(line("waiting")).toEqual({ text: "waiting text", tone: "plain" });
    expect(line("done")).toEqual({ text: "done text", tone: "plain" });
    for (const state of ["missed", "unknown", "failed"] as const) expect(line(state)).toEqual({ text: `${state} text`, tone: "warn" });
    expect(line("none")).toEqual({ text: "none text", tone: "plain" });
    expect(restartLine(run())).toBeNull();
  });
});

describe("day-14 outcomes, attention timer and cohort display (ADR 0032, slice 5)", () => {
  it("exposes the four verdict labels and includes outcome details on receipts", () => {
    expect(VERDICT_OPTIONS.map((v) => v.label)).toEqual([
      "Kept & noticed",
      "Kept, no difference noticed",
      "Undo / dislike",
      "Haven't seen yet"
    ]);
    const done = run({
      status: "merged",
      outcome: {
        findingId: 4,
        stage: "kept_noticed",
        exposures: 3,
        activeOwnerMs: 60_000,
        verdict: "kept_noticed",
        verdictLabel: "kept & noticed",
        verdictAt: "2026-12-16T08:00:00Z",
        verdictVia: "brief",
        partialReversal: false,
        mature: true,
        ageDays: 15,
        qgPoints: 2.5,
        qgStatus: "measured",
        qcPoints: 1.2,
        qcStatus: "measured",
        claudeUsage: { input: 18_000, output: 1_500, cacheRead: 0, durationMs: 5000 },
        timing: {
          fixMs: 120_000,
          proofMs: 30_000,
          proofRuns: 1,
          trainWaitMs: 60_000,
          trainServiceMs: 300_000,
          ciWaitMs: 180_000,
          ciExecutions: 2,
          mainCiExecutions: 1,
          ciWallMs: 240_000,
          ciBilledMinutes: 4
        }
      }
    });
    const lines = receiptLines(done);
    expect(lines).toContain("Claude review used 18k input and 1.5k output tokens.");
    expect(lines).toContain("Claude weekly pool: 1.2 points.");
    expect(lines).toContain("Seen 3 times on this surface (day 14 reached).");
    expect(lines).toContain("Verdict (brief): kept & noticed.");
    expect(lines).toContain("Train timing: fix 2 min, train 5 min (waited 1 min).");
    expect(lines).toContain("CI checks: 2 PR runs (4 billed min) + 1 main.");
  });

  it("accumulates visible active owner attention while ignoring hidden tabs and long idle gaps", () => {
    let clock = 10_000;
    let isVis = true;
    const timer = createAttentionTimer({ now: () => clock, idleMs: 60_000, visible: () => isVis });
    timer.start();
    clock += 20_000;
    timer.touch();
    // Hidden gap of 5 minutes is paused on visibilitychange and ignored.
    isVis = false;
    timer.pause();
    clock += 300_000;
    isVis = true;
    timer.touch();
    // Idle gap of 5 minutes caps at idleMs (60_000).
    clock += 300_000;
    expect(timer.take()).toBe(80_000);
    expect(timer.take()).toBe(0);
  });

  it("formats cohort K14 summary and marks reset/unmeasured pools unknown", () => {
    const view = cohortDisplay({
      summary: {
        at: "2026-12-16T08:00:00Z",
        maturityDays: 14,
        k14: {
          confirmed: 2,
          matureLabeled: 3,
          unknownMature: 1,
          lowerBound: 2,
          upperBound: 3,
          pendingCensored: 2,
          earlyNoticed: 1,
          revertedOrDisliked: 1,
          keptNoDifference: 0,
          notSeenMature: 1,
          smoothedPrecision: 0.6,
          smoothedNumerator: 3,
          smoothedDenominator: 5
        },
        slots: { requested: 6, started: 5, emptyQueue: 1, skipped: 0 },
        yield: { k14PerRequestedSlot: 0.3333, k14PerDay: 0.1429, cohortDays: 14 },
        costs: {
          activeOwnerMinutes: 12,
          activeMinutesPerK14: 6,
          qgKnownPoints: 10,
          qgStatus: "measured",
          qgPerK14: 5,
          qg5hPoints: 8,
          qcKnownPoints: 2,
          qcStatus: "partial",
          qcPerK14: null,
          qc5hPoints: 1,
          googleTokens: { input: 500_000, output: 80_000, thinking: 20_000, cacheRead: 1_000_000 },
          claudeTokens: { input: 30_000, output: 3_000, cacheRead: 10_000 }
        },
        throughput: {
          candidatesProduced: 4,
          mergedCount: 2,
          fixMinutes: { count: 4, totalMinutes: 16, avgMinutes: 4, p50Minutes: 3.5, p90Minutes: 7 },
          trainServiceMinutes: { count: 2, totalMinutes: 10, avgMinutes: 5, p50Minutes: 4.5, p90Minutes: 5.5, occupiedPerMergeMinutes: 5 },
          queueWaitMinutes: { count: 1, waitedRuns: 1, totalMinutes: 1, p50Minutes: 1, p90Minutes: 1, maxWaitMinutes: 1, maxQueueDepth: 2 },
          proofMinutes: { count: 4, totalMinutes: 2, p50Minutes: 0.5, p90Minutes: 0.8 },
          ci: {
            prExecutions: 5,
            mainExecutions: 2,
            wallMinutes: 9.2,
            prBilledMinutes: 10,
            estimatedMainBilledMinutes: 4,
            totalBilledMinutes: 14,
            p50PrRunMinutes: 1.8,
            p90PrRunMinutes: 2.5,
            monthlyProjectedMinutes: 30
          },
          saturation: {
            workersObserved: 2,
            fMinutes: 4,
            tMinutes: 5,
            maxMergesPerHour: 12,
            bottleneck: "train-bound",
            recommendAreaLeases: false,
            note: "Merge train T (5 min/merge) binds ahead of fix rate; CI latency or rebases govern throughput before area leases."
          }
        }
      },
      awaitingVerdict: []
    })!;
    expect(view.headline).toBe("2 kept & noticed (K14) · 2 pending day-14 · 60% smoothed");
    expect(view.details[0]).toContain("Mature bounds 2..3 (1 unknown at maturity, 1 reverted/disliked)");
    expect(view.details[1]).toContain("Owner time A: 12 min (6/K14) · Google QG: 10 pts (5/K14) · Claude QC: 2 pts + reset/unknown.");
    expect(view.details[2]).toContain("Train F: p50 3.5 / p90 7 min · T: p50 4.5 / p90 5.5 min (1 waited, depth 2).");
    expect(view.details[3]).toContain("CI billed: 14 min (5 PR + 2 main, ~30/30d)");
  });
});
