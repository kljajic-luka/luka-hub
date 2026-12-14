import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunFooter } from "../src/components/thread/RunFooter.tsx";
import {
  finishedAtMs,
  finishKind,
  formatAgo,
  formatClock,
  finishedLine
} from "../src/utils/finishedStamp.ts";

const at = new Date(2026, 11, 11, 14, 32, 0).getTime();
const min = 60_000;

describe("finished stamp under an agent reply", () => {
  it("uses the later of the saved time and the last stream event", () => {
    expect(finishedAtMs(new Date(at).toISOString(), at + 5 * min)).toBe(at + 5 * min);
    expect(finishedAtMs(new Date(at).toISOString(), undefined)).toBe(at);
    expect(finishedAtMs("", undefined)).toBeNull();
    expect(finishedAtMs("1970-01-01T00:00:00.000Z", undefined)).toBeNull();
  });

  it("says how long ago in plain words", () => {
    expect(formatAgo(at, at + 20_000)).toBe("just now");
    expect(formatAgo(at, at + 4 * min)).toBe("4 min ago");
    expect(formatAgo(at, at + 72 * min)).toBe("1 h 12 min ago");
    expect(formatAgo(at, at + 120 * min)).toBe("2 h ago");
    expect(formatAgo(at, at + 30 * 60 * min)).toBe("yesterday");
    expect(formatAgo(at, at + 3 * 24 * 60 * min)).toBe("3 days ago");
    expect(formatAgo(at + min, at)).toBe("just now");
  });

  it("shows the clock time, with the date once it is not today", () => {
    expect(formatClock(at, at + min, "en-GB")).toBe("14:32");
    expect(formatClock(at, at + 2 * 24 * 60 * min, "en-GB")).toBe("11 Dec, 14:32");
    expect(finishedLine("finished", at, at + 4 * min, "en-GB")).toBe("Finished 4 min ago · 14:32");
    expect(formatClock(at - 13 * 60 * min, at, "en-US")).toBe("1:32 AM");
  });

  it("says Stopped or Failed when the turn did not finish cleanly", () => {
    expect(finishKind(null)).toBe("finished");
    expect(finishKind({ error: "Aborted" })).toBe("stopped");
    expect(finishKind({ interrupted: true })).toBe("stopped");
    expect(finishKind({ error: "rate limited" })).toBe("failed");
  });

  it("renders the run footer as a machine-readable time element (ADR 0048 C1)", () => {
    const html = renderToStaticMarkup(createElement(RunFooter, { kind: "finished", workedMs: 4 * min, finishedAtMs: at, files: [] }));
    expect(html).toContain(`dateTime="${new Date(at).toISOString()}"`);
    expect(html).toMatch(/Worked for 4m · /);
    expect(html).toMatch(/title="Finished .+ · /);
  });
});

describe("how many days ago counts calendar days", () => {
  const sunday2300 = new Date(2026, 11, 6, 23, 0, 0).getTime();

  it("does not say yesterday for the day before yesterday", () => {
    const tuesday2100 = new Date(2026, 11, 8, 21, 0, 0).getTime();
    expect(formatAgo(sunday2300, tuesday2100), "Sunday 23:00 seen on Tuesday 21:00").toBe("2 days ago");
    const wed0030 = new Date(2026, 11, 9, 0, 30, 0).getTime();
    expect(formatAgo(sunday2300, wed0030), "Sunday 23:00 seen on Wednesday 00:30").toBe("3 days ago");
  });

  it("says yesterday for the calendar day before today", () => {
    const mon2300 = new Date(2026, 11, 7, 23, 30, 0).getTime();
    expect(formatAgo(sunday2300, mon2300)).toBe("yesterday");
    const monMorning = new Date(2026, 11, 7, 8, 0, 0).getTime();
    expect(formatAgo(new Date(2026, 11, 6, 7, 0, 0).getTime(), monMorning)).toBe("yesterday");
  });
});
