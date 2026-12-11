import { describe, expect, it } from "vitest";
import { clock, stallSpan, waitingLine, type WaitingInput } from "../src/utils/waitingTimeline.ts";

const SENT = 1_000_000;
const base = (over: Partial<WaitingInput> = {}): WaitingInput => ({ sentAt: SENT, now: SENT, stepCount: 0, agentName: "Claude Code", ...over });

/**
 * Walks a fixture the way the component does (re-asking at `nextAt`, or when an event
 * lands) and returns every change of the line as [ms after send, text].
 */
function timeline(firstEventMs: number, endMs: number, opts: { replyMs?: number } = {}) {
  const changes: [number, string][] = [];
  let last = "";
  const at = (ms: number) => {
    const now = SENT + ms;
    const arrived = ms >= firstEventMs;
    return waitingLine(base({
      now,
      firstEventAt: arrived ? SENT + firstEventMs : undefined,
      lastEventAt: arrived ? SENT + ms : undefined,
      progressVisible: arrived,
      stepCount: 0
    }));
  };
  let ms = 0;
  while (ms <= endMs) {
    const line = at(ms);
    if (line.text !== last) {
      changes.push([ms, line.text]);
      last = line.text;
    }
    const next = [line.nextAt === null ? Infinity : line.nextAt - SENT, ms < firstEventMs ? firstEventMs : Infinity, opts.replyMs ?? Infinity, endMs + 1]
      .filter((t) => t > ms);
    ms = Math.min(...next);
  }
  return changes;
}

describe("waiting timeline (ADR 0048 C4, report 5.5)", () => {
  it("formats the clock and the stall without running ahead", () => {
    expect(clock(42_999)).toBe("0:42");
    expect(clock(62_000)).toBe("1:02");
    expect(clock(3_729_000)).toBe("1:02:09");
    expect(stallSpan(62_400)).toBe("1m 02s");
    expect(stallSpan(3_780_000)).toBe("1h 03m");
  });

  it("0.5 s fixture: no indicator at all", () => {
    expect(timeline(500, 900)).toEqual([]);
    // The reply text itself is the indicator while it arrives under 10 s.
    expect(timeline(500, 9_000).map(([, t]) => t).filter(Boolean)).toEqual([]);
  });

  it("2 s fixture: the starting line at 1 s, held until the first event", () => {
    expect(timeline(2_000, 3_000)).toEqual([[1_000, "Starting Claude Code…"], [2_000, ""]]);
  });

  it("holds the starting line ≥ 0.5 s when the first event lands just after it showed", () => {
    expect(timeline(1_200, 2_000)).toEqual([[1_000, "Starting Claude Code…"], [1_500, ""]]);
  });

  it("15 s fixture: an elapsed clock from 10 s, ticking on the second", () => {
    const t = timeline(15_000, 15_000);
    expect(t[0]).toEqual([1_000, "Starting Claude Code…"]);
    expect(t[1]).toEqual([10_000, "Starting Claude Code… · 0:10"]);
    expect(t[2]).toEqual([11_000, "Starting Claude Code… · 0:11"]);
    expect(t.at(-1)).toEqual([15_000, "Working · 0:15"]);
  });

  it("70 s fixture: the stall is named at 60 s", () => {
    const t = timeline(70_000, 70_000);
    const stall = t.find(([, text]) => text.startsWith("Still waiting"));
    expect(stall).toEqual([60_000, "Still waiting on the model · 1m 00s"]);
    expect(t.find(([ms]) => ms === 62_000)?.[1]).toBe("Still waiting on the model · 1m 02s");
    expect(t.at(-1)).toEqual([70_000, "Working · 1:10"]);
  });

  it("names the running step, stays quiet while progress shows, counts steps after 10 s; never a percentage", () => {
    const first = SENT + 1_500;
    expect(waitingLine(base({ now: SENT + 3_000, firstEventAt: first, lastEventAt: SENT + 2_900, step: "Reading package.json", stepCount: 2 })).text).toBe("Reading package.json");
    expect(waitingLine(base({ now: SENT + 3_000, firstEventAt: first, lastEventAt: SENT + 2_900, progressVisible: true })).kind).toBe("none");
    expect(waitingLine(base({ now: SENT + 3_000, firstEventAt: first, lastEventAt: SENT + 2_900 })).text).toBe("Working");
    const long = waitingLine(base({ now: SENT + 42_300, firstEventAt: first, lastEventAt: SENT + 42_000, step: "Running npm test", stepCount: 12 }));
    expect(long.text).toBe("Working · 0:42 · Running npm test · 12 steps");
    expect(long.text).not.toMatch(/%|ETA|left/);
    expect(long.nextAt).toBe(SENT + 43_000);
  });

  it("counts the stall from the last model event, not the send", () => {
    const line = waitingLine(base({ now: SENT + 130_000, firstEventAt: SENT + 2_000, lastEventAt: SENT + 68_000, stepCount: 3 }));
    expect(line.text).toBe("Still waiting on the model · 1m 02s");
  });
});
