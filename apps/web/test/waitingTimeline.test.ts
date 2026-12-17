import { describe, expect, it } from "vitest";
import {
  WAIT_RIB_CYCLES,
  WAIT_RIB_CYCLE_MS,
  clock,
  stallSpan,
  waitingLine,
  waitingPlaceholder,
  waitingSoot,
  type WaitingInput
} from "../src/utils/waitingTimeline.ts";

const SENT = 1_000_000;
const base = (over: Partial<WaitingInput> = {}): WaitingInput => ({ sentAt: SENT, now: SENT, agentName: "Claude Code", ...over });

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
    const stall = t.find(([, text]) => text.startsWith("No update"));
    expect(stall).toEqual([60_000, "No update for 1m 00s"]);
    expect(t.find(([ms]) => ms === 62_000)?.[1]).toBe("No update for 1m 02s");
    expect(t.at(-1)).toEqual([70_000, "Working · 1:10"]);
  });

  it("names the running step, stays quiet while progress shows, counts only plan goals; never a percentage", () => {
    const first = SENT + 1_500;
    expect(waitingLine(base({ now: SENT + 3_000, firstEventAt: first, lastEventAt: SENT + 2_900, step: "Reading package.json" })).text).toBe("Reading package.json");
    expect(waitingLine(base({ now: SENT + 3_000, firstEventAt: first, lastEventAt: SENT + 2_900, progressVisible: true })).kind).toBe("none");
    expect(waitingLine(base({ now: SENT + 3_000, firstEventAt: first, lastEventAt: SENT + 2_900 })).text).toBe("Working");
    const long = waitingLine(base({ now: SENT + 42_300, firstEventAt: first, lastEventAt: SENT + 42_000, step: "Running npm test", plan: "2 of 4" }));
    expect(long.text).toBe("Running npm test · 2 of 4 · 0:42");
    expect(long.text).not.toMatch(/%|ETA|left/);
    expect(long.nextAt).toBe(SENT + 43_000);
  });

  it("counts the stall from the last model event, not the send", () => {
    const line = waitingLine(base({ now: SENT + 130_000, firstEventAt: SENT + 2_000, lastEventAt: SENT + 68_000 }));
    expect(line.text).toBe("No update for 1m 02s");
  });
});

/**
 * The calm slot's line at `ms` for one of three responses: `early` (words from 150 ms on, still
 * coming), `stalled` (the model never says anything) and `streaming` (a tool step at 1 s, words
 * from 2 s, both still going).
 */
function calmAt(kind: "early" | "stalled" | "streaming", ms: number) {
  const now = SENT + ms;
  const first = kind === "early" ? 150 : kind === "streaming" ? 1_000 : Infinity;
  const arrived = ms >= first;
  return waitingLine(base({
    calm: true,
    now,
    firstEventAt: arrived ? SENT + first : undefined,
    lastEventAt: arrived ? now : undefined,
    step: kind === "streaming" && arrived ? "Reading package.json" : null,
    textAt: kind === "early" && arrived ? now : undefined,
    progressVisible: kind === "early" ? arrived : kind === "streaming" && ms >= 2_000
  }));
}

describe("calm waiting timeline (ADR 0066 decision 5, Board 1 Wait A)", () => {
  it("300 ms: nothing new, whatever has arrived, so a short turn cannot flash", () => {
    for (const kind of ["early", "stalled", "streaming"] as const) {
      for (const ms of [0, 150, 300, 399]) expect(calmAt(kind, ms)).toMatchObject({ kind: "none", text: "", nextAt: SENT + 400 });
    }
    // A step that is already running waits for 400 ms too; the old line showed it at once.
    expect(waitingLine(base({ calm: true, now: SENT + 200, firstEventAt: SENT + 100, lastEventAt: SENT + 200, step: "Reading a.ts" })).kind).toBe("none");
    expect(waitingLine(base({ now: SENT + 200, firstEventAt: SENT + 100, lastEventAt: SENT + 200, step: "Reading a.ts" })).text).toBe("Reading a.ts");
  });

  it("400 ms: a true step, and never a shimmer", () => {
    expect(calmAt("early", 400)).toMatchObject({ kind: "step", text: "Writing reply", shimmer: false });
    expect(calmAt("stalled", 400)).toMatchObject({ kind: "starting", text: "Starting Claude Code…", shimmer: false });
    expect(calmAt("streaming", 400)).toMatchObject({ kind: "starting", text: "Starting Claude Code…", shimmer: false });
  });

  it("3 s: the step of the moment, no clock yet", () => {
    expect(calmAt("early", 3_000).text).toBe("Writing reply");
    expect(calmAt("stalled", 3_000).text).toBe("Starting Claude Code…");
    expect(calmAt("streaming", 3_000).text).toBe("Reading package.json");
  });

  it("10 s: the elapsed time joins the step, on the second", () => {
    expect(calmAt("early", 9_999).text).toBe("Writing reply");
    expect(calmAt("early", 10_000)).toMatchObject({ text: "Writing reply · 0:10", nextAt: SENT + 10_600 });
    expect(calmAt("stalled", 10_000).text).toBe("Starting Claude Code… · 0:10");
    expect(calmAt("streaming", 10_000).text).toBe("Reading package.json · 0:10");
  });

  it("60 s: the stall warning stays, only for a model that went silent", () => {
    expect(calmAt("stalled", 59_999).text).toBe("Starting Claude Code… · 0:59");
    expect(calmAt("stalled", 60_000)).toMatchObject({ kind: "stalled", text: "No update for 1m 00s" });
    expect(calmAt("early", 60_000)).toMatchObject({ kind: "working", text: "Writing reply · 1:00" });
    expect(calmAt("streaming", 60_000)).toMatchObject({ kind: "working", text: "Reading package.json · 1:00" });
    // Silent since its last step: the step is kept and the stall is named after it.
    const silent = waitingLine(base({ calm: true, now: SENT + 70_000, firstEventAt: SENT + 1_000, lastEventAt: SENT + 8_000, step: "Running npm test" }));
    expect(silent).toMatchObject({ kind: "stalled", text: "Running npm test · No update for 1m 02s" });
  });

  it("is never empty after 400 ms, and names no step that did not happen", () => {
    const real = new Set(["Starting Claude Code…", "Writing reply", "Reading package.json", "Working"]);
    for (const kind of ["early", "stalled", "streaming"] as const) {
      for (let ms = 400; ms <= 59_000; ms += 137) {
        const line = calmAt(kind, ms);
        expect(line.text, `${kind} at ${ms} ms`).not.toBe("");
        expect(real.has(line.text.replace(/ · \d+:\d\d$/, "")), `${kind} at ${ms} ms: "${line.text}"`).toBe(true);
      }
    }
    // Words on screen are "Writing reply" only while there are words; before them it is not said.
    expect(calmAt("streaming", 1_500).text).toBe("Reading package.json");
    expect(waitingLine(base({ calm: true, now: SENT + 1_500, firstEventAt: SENT + 500, lastEventAt: SENT + 1_400 })).text).toBe("Working");
  });

  it("holds the starting line 0.5 s when the first event lands just after it showed", () => {
    const at = (ms: number) => waitingLine(base({ calm: true, now: SENT + ms, firstEventAt: SENT + 450, lastEventAt: SENT + ms, textAt: SENT + ms, progressVisible: true }));
    expect(at(460).text).toBe("Starting Claude Code…");
    expect(at(460).nextAt).toBe(SENT + 900);
    expect(at(900).text).toBe("Writing reply");
  });

  it("leaves the old timeline as it was without Calm UI", () => {
    expect(waitingLine(base({ now: SENT + 400 })).kind).toBe("none");
    expect(waitingLine(base({ now: SENT + 1_000 }))).toMatchObject({ text: "Starting Claude Code…", shimmer: true });
    expect(waitingLine(base({ now: SENT + 3_000, firstEventAt: SENT + 500, lastEventAt: SENT + 2_900, progressVisible: true })).kind).toBe("none");
  });

  it("the ribbed line: from 3 s, one burst of four 1.2 s cycles inside five seconds, then still", () => {
    expect(WAIT_RIB_CYCLE_MS * WAIT_RIB_CYCLES).toBeLessThanOrEqual(5_000);
    expect(waitingPlaceholder(SENT, SENT + 400)).toEqual({ show: false, moving: false, nextAt: SENT + 3_000 });
    expect(waitingPlaceholder(SENT, SENT + 2_999).show).toBe(false);
    expect(waitingPlaceholder(SENT, SENT + 3_000)).toEqual({ show: true, moving: true, nextAt: SENT + 7_800 });
    expect(waitingPlaceholder(SENT, SENT + 7_799).moving).toBe(true);
    expect(waitingPlaceholder(SENT, SENT + 7_800)).toEqual({ show: true, moving: false, nextAt: null });
    expect(waitingPlaceholder(SENT, SENT + 60_000)).toEqual({ show: true, moving: false, nextAt: null });
  });

  it("Soot: as he was for 400 ms, one look at Luka at 10 s, sitting at 60 s and not at 12", () => {
    expect(waitingSoot(SENT, SENT + 300)).toEqual({ phase: "quiet", glance: false, nextAt: SENT + 400 });
    expect(waitingSoot(SENT, SENT + 400)).toEqual({ phase: "working", glance: false, nextAt: SENT + 10_000 });
    expect(waitingSoot(SENT, SENT + 3_000).glance).toBe(false);
    expect(waitingSoot(SENT, SENT + 10_000)).toEqual({ phase: "working", glance: true, nextAt: SENT + 10_875 });
    expect(waitingSoot(SENT, SENT + 10_875)).toEqual({ phase: "working", glance: false, nextAt: SENT + 60_000 });
    expect(waitingSoot(SENT, SENT + 12_000).phase).toBe("working");
    expect(waitingSoot(SENT, SENT + 59_999).phase).toBe("working");
    expect(waitingSoot(SENT, SENT + 60_000)).toEqual({ phase: "sitting", glance: false, nextAt: null });
    // The glance is one window: walking the timers meets it exactly once.
    let glances = 0;
    for (let now = SENT, was = false; ;) {
      const cue = waitingSoot(SENT, now);
      if (cue.glance && !was) glances += 1;
      was = cue.glance;
      if (cue.nextAt === null) break;
      now = cue.nextAt;
    }
    expect(glances).toBe(1);
  });
});

it("expires writing independently of bookkeeping, ages a real pause and resumes", () => {
  const at = (ms: number, step?: string, last = 1000) => waitingLine(base({
    calm: true, firstEventAt: SENT + 1000, lastEventAt: SENT + last, now: SENT + ms,
    textAt: SENT + 1000, progressVisible: true, step, lastAction: step && "Started tests"
  }));
  expect(at(1599)).toMatchObject({ text: "Writing reply", nextAt: SENT + 1600 });
  expect(at(1600).text).toBe("Working");
  expect(at(60999, "Running npm test").kind).toBe("working");
  expect(at(61000, "Running npm test").text).toContain("Last update 1m ago · Started tests");
  expect(at(301000, "Running npm test").text).toContain("Last update 5m ago");
  expect(at(301000, "Running npm test", 300000).kind).toBe("working");
});
