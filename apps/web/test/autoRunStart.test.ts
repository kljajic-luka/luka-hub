import { describe, expect, it } from "vitest";
import type { AutoRunAccountView, AutoRunFindingsView, AutoRunStartReason, AutoRunStartView, AutoRunState } from "../src/types.ts";
import {
  START_REASONS_STAY_MS,
  checklistRows,
  codexSeatCopy,
  nextSeatLine,
  queueCopy,
  queueMore,
  queueNoteFrom,
  reasonLine,
  seatState,
  startLines,
  startPanelMode,
  startTitle,
  whenText
} from "../src/utils/autoRunStart.ts";
import { CLAUDE_SLOT, CODEX_SLOT } from "../src/utils/autoRunSupervisor.ts";

/** "Start tells the truth" (agents plan, slice a; ADR 0057): what a Start click shows. */

const now = new Date(2026, 11, 12, 15, 0, 0);
const at = (h: number, m = 0, day = 12) => new Date(2026, 11, day, h, m, 0).toISOString();
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function account(slot: number, over: Partial<AutoRunAccountView> = {}): AutoRunAccountView {
  return { slot, label: slot === CLAUDE_SLOT ? "Claude" : `A${slot}`, email: null, signedIn: true, finding: null, pausedUntil: null, pauseReason: null, liveRunId: null, quota: null, ...over };
}

const findings = (over: Partial<AutoRunFindingsView> = {}): AutoRunFindingsView => ({ queued: 0, waitingForBrowser: 0, needsLuka: 0, claimed: 0, resolved: 0, next: [], needsYou: [], ...over });

function state(over: Partial<AutoRunState> = {}): AutoRunState {
  return {
    enabled: true,
    at: now.toISOString(),
    killSwitch: false,
    cap: 3,
    capSource: "default",
    usedToday: 0,
    accounts: [account(1), account(3), account(CLAUDE_SLOT)],
    runs: [],
    findings: findings(),
    ...over
  };
}

function start(over: Partial<AutoRunStartView> = {}): AutoRunStartView {
  return {
    at: now.toISOString(),
    status: "done",
    steps: (["kill_switch", "identity", "seats", "quota", "main", "claim"] as const).map((id) => ({ id, status: "ok" as const })),
    reasons: [],
    runIds: [],
    ...over
  };
}

const reason = (slot: number, code: AutoRunStartReason["code"], over: Partial<AutoRunStartReason> = {}): AutoRunStartReason => ({ slot, code, text: `server text for ${code}`, ...over });

describe("reason to line and action", () => {
  it("an empty queue says so, says when main is being checked, and offers to add a finding", () => {
    const idle = reasonLine(reason(1, "empty_queue"), state(), now);
    expect(idle).toEqual({ key: "empty_queue", text: "The queue is empty.", tone: "plain", action: { kind: "add_finding", label: "Add a finding" } });
    const sweeping = reasonLine(reason(1, "empty_queue"), state({ sweep: { status: "running", at: now.toISOString() } }), now);
    expect(sweeping.text).toBe("The queue is empty. Checking main for new findings.");
    // Run on one finding that another run took meanwhile: no action fixes that.
    expect(reasonLine(reason(3, "empty_queue"), state(), now, 12)).toEqual({ key: "empty_queue", text: "F12 was already taken by another run.", tone: "plain" });
  });

  it("a pause Luka set offers Resume, a quota pause says when it resets and offers Resume anyway", () => {
    const until = at(19, 18);
    expect(reasonLine(reason(1, "paused_by_luka", { until }), state(), now)).toEqual({
      key: "paused_by_luka:1",
      text: `A1 is paused until ${clock(until)}.`,
      tone: "plain",
      action: { kind: "resume", label: "Resume", slot: 1 }
    });
    expect(reasonLine(reason(1, "paused_for_quota", { until }), state(), now)).toEqual({
      key: "paused_for_quota:1",
      text: `A1 hit its limit. It resets at ${clock(until)}.`,
      tone: "plain",
      action: { kind: "resume", label: "Resume anyway", slot: 1 }
    });
  });

  it("low quota names what is left, what a run needs and the reset, with no action", () => {
    const until = at(19, 18);
    const line = reasonLine(reason(CLAUDE_SLOT, "low_quota", { until, quota: { leftPercent: 12, neededPercent: 40, window: "5h" } }), state(), now);
    expect(line).toEqual({ key: `low_quota:${CLAUDE_SLOT}`, text: `Claude has 12% left of its 5-hour window and a run needs 40%. It resets at ${clock(until)}.`, tone: "plain" });
    expect(reasonLine(reason(3, "low_quota", { quota: { leftPercent: 13, neededPercent: 20, window: "week" } }), state(), now).text).toBe("A3 has 13% left of its weekly window and a run needs 20%.");
    // An older server sends no numbers: its own sentence is shown.
    expect(reasonLine(reason(3, "low_quota"), state(), now).text).toBe("server text for low_quota");
  });

  it("the cap offers one more, a Google seat that is signed out opens Usage, a working seat has nothing to press", () => {
    expect(reasonLine(reason(1, "cap"), state({ cap: 3, usedToday: 3 }), now)).toEqual({
      key: "cap",
      text: "Today's cap of 3 is used up.",
      tone: "plain",
      action: { kind: "raise_cap", label: "Raise the cap to 4", cap: 4 }
    });
    expect(reasonLine(reason(1, "cap"), state({ cap: 15, usedToday: 15 }), now).action).toBeUndefined();
    expect(reasonLine(reason(3, "not_signed_in"), state(), now)).toEqual({ key: "not_signed_in:3", text: "A3 is not signed in.", tone: "plain", action: { kind: "open_usage", label: "Open Usage" } });
    expect(reasonLine(reason(CLAUDE_SLOT, "not_signed_in"), state(), now)).toEqual({
      key: `not_signed_in:${CLAUDE_SLOT}`,
      text: "Check or confirm your personal Claude sign-in in Usage.",
      tone: "plain",
      action: { kind: "open_usage", label: "Open Usage" }
    });
    expect(reasonLine(reason(1, "working"), state(), now)).toEqual({ key: "working:1", text: "A1 is already working.", tone: "plain" });
  });

  it("says a reset time by its day", () => {
    expect(whenText(at(19, 18), now)).toBe(`at ${clock(at(19, 18))}`);
    expect(whenText(at(9, 0, 13), now)).toBe(`tomorrow at ${clock(at(9, 0, 13))}`);
    expect(whenText(at(9, 0, 15), now)).toMatch(/^on .+ at /);
  });
});

describe("what a Start that started nothing leaves on the sheet", () => {
  const paused = account(1, { pausedUntil: at(19, 18), pauseReason: "luka" });

  it("says the same reason once for several seats, and keeps one line per seat otherwise", () => {
    const s = state({ accounts: [paused, account(3), account(CLAUDE_SLOT)] });
    const lines = startLines(start({ reasons: [reason(1, "paused_by_luka", { until: at(19, 18) }), reason(3, "empty_queue"), reason(CLAUDE_SLOT, "empty_queue")] }), s, now);
    expect(lines.map((l) => l.key)).toEqual(["paused_by_luka:1", "empty_queue"]);
  });

  it("drops a reason once it is no longer the case", () => {
    const reasons = [reason(1, "paused_by_luka", { until: at(19, 18) }), reason(3, "cap"), reason(CLAUDE_SLOT, "low_quota", { until: at(19, 18) })];
    const low = { at: "", headroomPercent: 12, limiting: "5h" as const, resetsAt: at(19, 18), belowMinimum: true, neededPercent: 40 };
    const before = state({ accounts: [paused, account(3), account(CLAUDE_SLOT, { quota: low })], usedToday: 3 });
    expect(startLines(start({ reasons }), before, now)).toHaveLength(3);
    // Luka tapped Resume and raised the cap; Claude's window has reset.
    const after = state({ accounts: [account(1), account(3), account(CLAUDE_SLOT, { quota: low })], usedToday: 3, cap: 4 });
    expect(startLines(start({ reasons }), after, new Date(2026, 11, 12, 19, 30))).toEqual([]);
    // A finding arrived: the empty queue is no longer true.
    expect(startLines(start({ reasons: [reason(1, "empty_queue")] }), state({ findings: findings({ queued: 1 }) }), now)).toEqual([]);
  });

  it("shows the check that failed outright when no seat has a reason", () => {
    const steps = start().steps.map((s) => (s.id === "identity" ? { ...s, status: "failed" as const, detail: "gh is signed in as someone-else, not kljajic-luka (AGENTS.md rule 7)." } : s.id === "kill_switch" ? s : { ...s, status: "pending" as const }));
    expect(startLines(start({ steps }), state(), now)).toEqual([{ key: "step:identity", text: "gh is signed in as someone-else, not kljajic-luka (AGENTS.md rule 7).", tone: "error" }]);
    const killed = start().steps.map((s) => (s.id === "kill_switch" ? { ...s, status: "failed" as const, detail: "The kill switch is on." } : { ...s, status: "pending" as const }));
    expect(startLines(start({ steps: killed }), state({ killSwitch: true }), now)).toEqual([{ key: "step:kill_switch", text: "The kill switch is on.", tone: "plain" }]);
    // Turned off since: nothing left to say.
    expect(startLines(start({ steps: killed }), state(), now)).toEqual([]);
  });

  it("the panel checks on the click, gives way to a run, and keeps reasons until dismissed or 15 minutes old", () => {
    const base = { clicked: false, lines: 1, dismissedAt: null, now };
    expect(startPanelMode({ ...base, start: null })).toBe("hidden");
    expect(startPanelMode({ ...base, start: null, clicked: true })).toBe("checking");
    expect(startPanelMode({ ...base, start: start({ status: "checking" }) })).toBe("checking");
    expect(startPanelMode({ ...base, start: start({ runIds: ["a1-x"] }) })).toBe("hidden");
    expect(startPanelMode({ ...base, start: start() })).toBe("reasons");
    expect(startPanelMode({ ...base, start: start(), lines: 0 })).toBe("hidden");
    expect(startPanelMode({ ...base, start: start(), dismissedAt: now.toISOString() })).toBe("hidden");
    expect(startPanelMode({ ...base, start: start(), now: new Date(now.getTime() + START_REASONS_STAY_MS + 1000) })).toBe("hidden");
    // A new click shows its checklist even over old reasons.
    expect(startPanelMode({ ...base, start: start(), clicked: true })).toBe("checking");
    expect(startTitle(undefined, "checking")).toBe("Starting a run");
    expect(startTitle(12, "checking")).toBe("Starting F12");
    expect(startTitle(undefined, "reasons")).toBe("Nothing started");
    expect(startTitle(12, "reasons")).toBe("F12 did not start");
  });
});

describe("the checklist", () => {
  it("shows its first check as running the moment of the click, before the hub has answered", () => {
    const rows = checklistRows(null);
    expect(rows.map((r) => r.label)).toEqual(["Kill switch", "GitHub identity", "Seats", "Quota and cap", "Latest main", "Claim a finding"]);
    expect(rows.map((r) => r.status)).toEqual(["active", "pending", "pending", "pending", "pending", "pending"]);
  });

  it("ticks as the hub reports, and stops at a failed check", () => {
    const steps = start().steps.map((s, i) => (i < 2 ? { ...s, detail: "Off." } : { ...s, status: "pending" as const }));
    expect(checklistRows(start({ status: "checking", steps })).map((r) => r.status)).toEqual(["ok", "ok", "active", "pending", "pending", "pending"]);
    expect(checklistRows(start({ status: "checking", steps }))[0].detail).toBe("Off.");
    const failed = steps.map((s, i) => (i === 2 ? { ...s, status: "failed" as const, detail: "No seat is free." } : s));
    expect(checklistRows(start({ status: "checking", steps: failed })).map((r) => r.status)).toEqual(["ok", "ok", "failed", "pending", "pending", "pending"]);
  });
});

describe("the queue", () => {
  it("says where the next run goes, or why no seat is free", () => {
    expect(nextSeatLine(state({ nextSeat: { slot: CLAUDE_SLOT } }))).toEqual({ text: "Runs on Claude Sonnet", free: true });
    expect(nextSeatLine(state({ nextSeat: { slot: 1 } }))).toEqual({ text: "Runs on A1", free: true });
    expect(nextSeatLine(state({ nextSeat: { slot: null, reason: "No seat is free: Claude is low on quota, A1 is paused, A3 is not signed in." } }))).toEqual({
      text: "No seat is free: Claude is low on quota, A1 is paused, A3 is not signed in.",
      free: false
    });
    // An older server sends no next seat.
    expect(nextSeatLine(state())).toBeNull();
  });

  it("has copy for none, one and many", () => {
    expect(queueCopy(state())).toBe("Nothing is queued.");
    expect(queueCopy(state({ findings: findings({ queued: 1 }) }))).toBe("1 finding is ready.");
    expect(queueCopy(state({ findings: findings({ queued: 12, claimed: 2 }) }))).toBe("12 findings are ready · 2 being fixed.");
    expect(queueCopy(state({ findings: undefined }))).toBe("");
    const next = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, label: `F${i + 1}`, title: "t", route: null, source: "luka" as const, status: "queued" as const, proofKind: "vitest" as const, score: 1, frequency: 1, outcome: null, claimSlot: null, updatedAt: "" }));
    expect(queueMore(state({ findings: findings({ queued: 12, next }) }))).toBe("and 4 more");
    expect(queueMore(state({ findings: findings({ queued: 8, next }) }))).toBeNull();
  });

  it("names a seat's state in a word or two", () => {
    expect(seatState(account(1))).toBe("Idle");
    expect(seatState(account(1, { pausedUntil: at(19) }))).toBe("Paused");
    expect(seatState(account(1, { signedIn: false }))).toBe("Not signed in");
    expect(seatState(account(1, { liveRunId: "a1-x", finding: { id: 12, label: "F12", title: "t" } }))).toBe("Working on F12");
  });

  it("the Codex switch is off, says what turning it on does, and cannot be turned on without Codex", () => {
    expect(codexSeatCopy(state())).toBeNull();
    const off = codexSeatCopy(state({ codexSeat: { available: true, on: false } }))!;
    expect(off).toMatchObject({ on: false, available: true, status: "Off", action: "Turn on" });
    expect(off.detail).toBe("When on, Codex joins as the last seat, on your ChatGPT plan. A run can then start on it, or move to it when another seat hits its limit.");
    const on = codexSeatCopy(state({ codexSeat: { available: true, on: true } }))!;
    expect(on).toMatchObject({ on: true, status: "On", action: "Turn off" });
    expect(codexSeatCopy(state({ codexSeat: { available: false, on: false } }))).toMatchObject({ available: false, status: "Off", detail: "Codex is not set up on this hub, so it cannot be a seat." });
    expect(reasonLine(reason(CODEX_SLOT, "not_signed_in"), state(), now)).toMatchObject({ text: "Codex is not signed in with your ChatGPT plan. Check it in Usage.", action: { kind: "open_usage" } });
    expect(nextSeatLine(state({ nextSeat: { slot: CODEX_SLOT } }))).toEqual({ text: "Runs on Codex", free: true });
  });
});

describe("Queue as Auto Run", () => {
  it("starts from the selection, else from the message's first 280 characters, on one line", () => {
    expect(queueNoteFrom("  the Resume button\n is hidden ", "whole message")).toBe("the Resume button is hidden");
    expect(queueNoteFrom("", "Short reply.\n\nSecond paragraph.")).toBe("Short reply. Second paragraph.");
    const long = queueNoteFrom("", "word ".repeat(200));
    expect(long.length).toBeLessThanOrEqual(280);
    expect(long.endsWith("word…")).toBe(true);
    expect(queueNoteFrom("", "x".repeat(400))).toHaveLength(280);
  });
});
